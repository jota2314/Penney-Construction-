import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NoCard } from "./card";
import type { Result } from "./connector";
import type { Effect } from "./policy";
import type { Card } from "./types";

/**
 * What the app itself can do and the connector cannot: the person's Google Calendar, every email, telling crew and subs
 * about the schedule, sending bids, splitting a bill, a job's money and the app's own PDFs.
 */
type Args = Record<string, unknown>;
type Row = Card["rows"][number];
type Told = { emailed: string[]; skipped: string[]; error?: string };
/** The app's own functions, passed in so they can be tested without sending anything. */
export type App = {
  google: (url: string, init?: RequestInit) => Promise<Response>;
  confirm: (itemId: string, projectId: string, confirmedWith?: string) => Promise<{ error: string | null; notify?: Told }>;
  tell: (itemId: string, changes: string[]) => Promise<Told>;
  split: (invoiceId: string, pieces: { projectId: string; lineItemId?: string; amount: number; note?: string }[]) => Promise<{ error?: string }>;
  sendBids: (body: Args) => Promise<{ sent?: number; attachedFiles?: number; results?: { name: string; success: boolean; error?: string }[]; error?: string }>;
};
export type AppDeps = { app: App; db: SupabaseClient; who: { id: string; role?: string; email?: string } };

const str = { type: "string" } as const;
const strs = (description: string) => ({ type: "array", items: { type: "string" }, description }) as const;
const day = { type: "string", description: "YYYY-MM-DD" } as const;
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): Anthropic.Tool =>
  ({ name, description, input_schema: { type: "object", properties, required, additionalProperties: false } });

export const APP_TOOLS: Anthropic.Tool[] = [
  tool("search_emails", "Search every email the office has sent or received, newest first. query: words that must all appear in the subject, sender, receiver or first lines. For what is waiting on the person use mine true and open_only true. Read one in full with read_email.",
    { query: str, person: { type: "string", description: "Part of a name or address, sender or receiver." }, project_id: str, from_date: day, to_date: day, way: { type: "string", enum: ["received", "sent"] }, mine: { type: "boolean", description: "Only their own mailbox." }, open_only: { type: "boolean", description: "Only ones not marked done." }, limit: { type: "integer", minimum: 1, maximum: 50 } }),
  tool("sort_emails", "Mark emails done, clear them away, reopen them, or put them on a job. Only for emails they mean; it does not delete anything.",
    { email_ids: strs("From search_emails."), mark: { type: "string", enum: ["done", "clear", "reopen"] }, project_id: str }, ["email_ids"]),
  tool("read_calendar", "The person's own Google Calendar between two dates, both included: what, when, where, who. Use it to answer when they are free and before adding something. Jobs and crews are in read_schedule.",
    { from_date: day, to_date: day }, ["from_date", "to_date"]),
  tool("calendar_event", "Add, change or remove an event on the person's own Google Calendar. Times are Eastern. Guests get Google's invite, change or cancel email, so those show a card first. To change or remove, event_id from read_calendar; pass only what changes; guests is the whole new list. A visit tied to a job also goes on the job's schedule with add_schedule_items, a town inspection with save_inspection.",
    { action: { type: "string", enum: ["add", "change", "remove"] }, event_id: str, title: str, date: day, start_time: { type: "string", description: "HH:MM, 24 hour" }, end_time: { type: "string", description: "HH:MM, 24 hour. Left out: one hour." }, location: str, notes: { type: "string", description: "Guests can read this." }, guests: strs("Email addresses already in the app.") }, ["action"]),
  tool("read_schedule", "The job schedule between two dates: each item with its job, dates, status, whether it is confirmed, and the crew and subs on it by name. Leave out project_id for every job. Use it for who is where, what is next, and what is not confirmed or has nobody on it.",
    { from_date: day, to_date: day, project_id: str, scope: { type: "string", enum: ["daily", "master"], description: "daily: a day's work. master: the plan." } }, ["from_date", "to_date"]),
  tool("confirm_schedule_item", "Confirm a schedule item and email the crew and subs on it that they are scheduled, as Confirm & notify on the board does. It needs people and a budget line first (update_schedule_item).",
    { schedule_item_id: str, project_id: str, confirmed_with: { type: "string", description: "Who said yes to the date, if they told you." } }, ["schedule_item_id", "project_id"]),
  tool("notify_schedule_item", "Email the crew and subs on an already confirmed schedule item that it changed. Use it right after update_schedule_item changed the dates or people of a confirmed item.",
    { schedule_item_id: str, project_id: str, changes: strs("What changed, one short line each, such as: Moved from Mon Jan 4 to Wed Jan 6.") }, ["schedule_item_id", "project_id", "changes"]),
  tool("send_bids", "Email a scope and drawings to several subs for a price, one separate email to each, and track them on the job's Bids. {{contactName}} in the body becomes each sub's name. Always attach the drawings. Never put Penney's price, budget or another sub in it.",
    { project_id: str, trade: str, scope: str, due_date: day, subcontractor_ids: strs("From find_records subcontractor."), file_ids: strs("From find_records project_file: the latest drawings and specs."), subject: str, body: str, estimate_line_item_id: str }, ["project_id", "trade", "scope", "subcontractor_ids", "file_ids", "subject", "body"]),
  tool("split_bill", "Split one vendor or sub bill over budget lines or jobs. The pieces must add up to the bill to the penny.",
    { invoice_id: { type: "string", description: "From search_bills." }, pieces: { type: "array", minItems: 2, maxItems: 40, items: { type: "object", properties: { project_id: str, line_item_id: str, amount: { type: "number" }, note: str }, required: ["project_id", "amount"], additionalProperties: false } } }, ["invoice_id", "pieces"]),
  tool("job_money", "A job's money: contract, change orders, received, still owed, spent against budget, and each budget line with what is left. Penney's own numbers, never for a client or sub.", { project_id: str }, ["project_id"]),
  tool("still_open", "Across every job at once: change orders sent and not signed, change orders never sent, or subs asked on the Bids list who have not priced. Prices also come by email or phone, so check search_emails before saying a sub never answered.",
    { kind: { type: "string", enum: ["change_orders_not_signed", "change_orders_not_sent", "bids_not_back"] } }, ["kind"]),
  tool("make_pdf", "A link to one of the app's own PDFs for them to open or save: a job's proposal, its money report, or a change order.",
    { kind: { type: "string", enum: ["proposal", "money_report", "change_order"] }, project_id: str, estimate_id: str, change_order_id: str }, ["kind"]),
];
export const isApp = (name: string) => APP_TOOLS.some((t) => t.name === name);
const READS = new Set(["search_emails", "read_calendar", "read_schedule", "job_money", "still_open", "make_pdf"]);

/** Anything that reaches another person, removes something or moves money waits for the tap. */
export function appEffect(name: string, args: Args): Effect {
  if (READS.has(name)) return "read";
  if (name === "sort_emails") return "do";
  // A change may have guests the assistant did not mention, so only a plain new event of their own goes straight in.
  if (name === "calendar_event") return args.action === "add" && !list(args.guests).length ? "do" : "ask";
  return "ask";
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const OURS = "penneyconstructioninc.com";
const CAL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const ZONE = "America/New_York";
class Stop extends Error {}
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const good = (v: unknown): Result => { const t = JSON.stringify(v); return { ok: true, text: t, content: t }; };
const bad = (error: string): Result => ({ ok: false, text: error, content: error, error });
const money = (n: unknown) => Number(n).toLocaleString("en-US", { style: "currency", currency: "USD" });
const id = (v: unknown, what: string) => { if (typeof v !== "string" || !UUID.test(v)) throw new Stop(`${what} is not a real id. Look it up first.`); return v; };
const date = (v: unknown) => { const s = String(v); const d = new Date(`${s}T12:00:00Z`); if (!DAY.test(s) || Number.isNaN(+d) || d.toISOString().slice(0, 10) !== s) throw new Stop(`${s} is not a real date.`); return s; };
const long = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const span = (a: string, b: string) => (a === b ? long(a) : `${long(a)} to ${long(b)}`);
const shift = (s: string, n: number) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const clock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
async function rows<T = Args>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await q;
  if (error) throw new Stop(`The app could not look that up: ${error.message}`);
  return (data ?? []) as T[];
}
const jobName = (p?: Args | null) => [p?.project_number, p?.name].filter(Boolean).join(" ");
async function job(db: SupabaseClient, projectId: unknown) {
  const [p] = await rows(db.from("projects").select("id,name,project_number").eq("id", id(projectId, "project_id")));
  if (!p) throw new Stop("That job could not be found.");
  return p;
}

// ── Calendar ──
type Event = { id: string; status?: string; summary?: string; description?: string; location?: string; start?: { date?: string; dateTime?: string }; end?: { date?: string; dateTime?: string }; attendees?: { email: string; responseStatus?: string; self?: boolean }[]; recurringEventId?: string; organizer?: { self?: boolean } };
async function calendar(app: App, url: string, init?: RequestInit): Promise<Event & { items?: Event[]; nextPageToken?: string }> {
  let res: Response;
  try { res = await app.google(url, init); }
  catch { throw new Stop("Google Calendar is not connected. They need to sign out and back in with Google."); }
  if (!res.ok) throw new Stop(res.status === 401 || res.status === 403 ? "Google did not allow it. They may need to sign out and back in with Google." : res.status === 404 || res.status === 410 ? "That event is not on the calendar any more." : `Google Calendar gave an error (${res.status}). Nothing was changed.`);
  return res.status === 204 ? ({} as Event) : res.json();
}
const eventUrl = (eventId: unknown) => { if (typeof eventId !== "string" || !/^[\w-]{5,1024}$/.test(eventId)) throw new Stop("event_id comes from read_calendar."); return `${CAL}/${encodeURIComponent(eventId)}`; };
const others = (e: Event) => (e.attendees ?? []).filter((a) => !a.self);
function when(e: Event) {
  if (e.start?.date) return { date: e.start.date, all_day_until: shift(e.end?.date ?? shift(e.start.date, 1), -1) };
  return { date: e.start?.dateTime?.slice(0, 10) ?? "", start: e.start?.dateTime?.slice(11, 16) ?? "", end_date: e.end?.dateTime?.slice(0, 10) ?? "", end: e.end?.dateTime?.slice(11, 16) ?? "" };
}
async function between(app: App, from: string, to: string) {
  const items: Event[] = [];
  let page: string | undefined;
  do {
    // Asked a day wide on both sides, then cut to the days as Eastern time sees them.
    const q = new URLSearchParams({ timeMin: `${shift(from, -1)}T00:00:00Z`, timeMax: `${shift(to, 2)}T00:00:00Z`, singleEvents: "true", orderBy: "startTime", maxResults: "250", timeZone: ZONE, ...(page ? { pageToken: page } : {}) });
    const r = await calendar(app, `${CAL}?${q}`);
    items.push(...(r.items ?? []));
    page = r.nextPageToken;
  } while (page && items.length < 1000);
  return items.filter((e) => { const w = when(e); return e.status !== "cancelled" && w.date <= to && (w.all_day_until ?? w.end_date ?? w.date) >= from; });
}
/** Start and end for a new time. A change keeps how long the event was. */
function times(a: Args, old?: Event) {
  if (!old && !(a.date && a.start_time)) throw new Stop("It needs a title, a date and a start time.");
  if (old && !a.date && !a.start_time && !a.end_time) return {};
  const was = old ? when(old) : undefined;
  if (old && !was?.start && !a.start_time) throw new Stop("That is an all-day event. Give a start time to change it.");
  const d = date(a.date ?? was?.date), start = String(a.start_time ?? was?.start);
  if (!TIME.test(start) || (a.end_time !== undefined && !TIME.test(String(a.end_time)))) throw new Stop("Times are HH:MM, 24 hour.");
  const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const kept = was?.start && was.end ? min(was.end) - min(was.start) + (was.end_date !== was.date ? 1440 : 0) : 60;
  const until = a.end_time !== undefined ? min(String(a.end_time)) : min(start) + kept;
  if (a.end_time !== undefined && until <= min(start)) throw new Stop("It would end before it starts.");
  const end = `${String(Math.floor((until % 1440) / 60)).padStart(2, "0")}:${String(until % 60).padStart(2, "0")}`, last = shift(d, Math.floor(until / 1440));
  return { start: { dateTime: `${d}T${start}:00`, timeZone: ZONE }, end: { dateTime: `${last}T${end}:00`, timeZone: ZONE } };
}
const spoken = (t: ReturnType<typeof times>) => (t.start ? `${long(t.start.dateTime.slice(0, 10))}, ${clock(t.start.dateTime.slice(11, 16))} to ${clock(t.end!.dateTime.slice(11, 16))}` : undefined);
const spokenOld = (e: Event) => { const w = when(e); return w.start ? `${long(w.date)}, ${clock(w.start)} to ${clock(w.end!)}` : `${long(w.date)}, all day`; };
async function known(db: SupabaseClient, guests: string[]) {
  for (const g of guests) {
    if (!/^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/i.test(g)) throw new Stop(`${g} is not an email address.`);
    const like = g.replace(/[\\%_]/g, "\\$&");
    const found = await Promise.all(["profiles", "customers", "subcontractors", "employees", "leads"].map((t) => rows(db.from(t).select("id").ilike("email", like).limit(1))));
    if (!found.some((f) => f.length)) throw new Stop(`${g} is not anybody in the app. Never guess an address; add the contact first if they gave it to you.`);
  }
}
function eventBody(a: Args, old?: Event) {
  if (!old && !text(a.title)) throw new Stop("It needs a title, a date and a start time.");
  return {
    ...(a.title !== undefined ? { summary: String(a.title) } : {}), ...(a.location !== undefined ? { location: String(a.location) } : {}), ...(a.notes !== undefined ? { description: String(a.notes) } : {}),
    ...times(a, old), ...(a.guests !== undefined ? { attendees: [...(old?.attendees ?? []).filter((x) => x.self), ...list(a.guests).map((email) => old?.attendees?.find((x) => x.email.toLowerCase() === email.toLowerCase()) ?? { email })] } : {}),
  };
}

// ── Schedule ──
type Item = { id: string; project_id: string; name: string; start_date: string; end_date: string; status: string; is_confirmed: boolean; phase_scope?: string; notes?: string; estimate_line_item_id?: string | null; assigned_employee_ids?: string[] | null; assigned_sub_ids?: string[] | null; project?: Args };
type Person = { id: string; name: string; email?: string | null };
async function people(db: SupabaseClient, items: Item[]) {
  const pick = (k: "assigned_employee_ids" | "assigned_sub_ids") => [...new Set(items.flatMap((i) => i[k] ?? []))];
  const crew = pick("assigned_employee_ids"), subs = pick("assigned_sub_ids");
  const [e, s] = await Promise.all([
    crew.length ? rows(db.from("employees").select("id,first_name,last_name,email").in("id", crew)) : [],
    subs.length ? rows(db.from("subcontractors").select("id,company_name,contact_name,email").in("id", subs)) : [],
  ]);
  return new Map<string, Person>([
    ...e.map((x): [string, Person] => [String(x.id), { id: String(x.id), name: [x.first_name, x.last_name].filter(Boolean).join(" "), email: x.email as string }]),
    ...s.map((x): [string, Person] => [String(x.id), { id: String(x.id), name: String(x.company_name || x.contact_name), email: x.email as string }]),
  ]);
}
async function scheduled(db: SupabaseClient, a: Args) {
  const [item] = await rows<Item>(db.from("schedule_phases").select("*").eq("id", id(a.schedule_item_id, "schedule_item_id")).eq("project_id", id(a.project_id, "project_id")));
  if (!item) throw new Stop("That schedule item is not on that job.");
  const who = await people(db, [item]);
  const on = [...(item.assigned_employee_ids ?? []), ...(item.assigned_sub_ids ?? [])].map((x) => who.get(x)).filter((x): x is Person => Boolean(x));
  return { item, on };
}
const toldText = (t: Told | undefined) => (t?.error ? `The emails did not go out: ${t.error}` : `Emailed: ${t?.emailed.join(", ") || "nobody"}.${t?.skipped.length ? ` Not emailed: ${t.skipped.join(", ")}.` : ""}`);

// ── Bids ──
const NOT_FOR_SUBS = new Set(["estimates", "invoices", "contracts", "pricing", "quotes", "proposals"]);
async function bid(db: SupabaseClient, a: Args) {
  const p = await job(db, a.project_id);
  const subIds = [...new Set(list(a.subcontractor_ids))], fileIds = [...new Set(list(a.file_ids))];
  [...subIds, ...fileIds].forEach((x) => id(x, "One of the ids"));
  if (!subIds.length) throw new Stop("Say which subs.");
  if (!fileIds.length) throw new Stop("Attach the drawings. If the job has none, tell them; a bid never goes out without drawings.");
  if (a.due_date) date(a.due_date);
  if (!text(a.subject) || !text(a.body)) throw new Stop("Write the subject and the message.");
  const [subs, files, old] = await Promise.all([
    rows(db.from("subcontractors").select("id,company_name,contact_name,email,is_active").in("id", subIds)),
    rows(db.from("project_files").select("id,filename,size,category,storage_path").eq("project_id", String(p.id)).in("id", fileIds)),
    rows(db.from("project_file_overrides").select("file_key,category,superseded_at").eq("project_id", String(p.id))),
  ]);
  if (subs.length !== subIds.length) throw new Stop("One of those subs could not be found.");
  const none = subs.filter((s) => !s.email || s.is_active === false).map((s) => s.company_name);
  if (none.length) throw new Stop(`${none.join(", ")}: no email in the app, or not active. Leave them out or get the address.`);
  if (files.length !== fileIds.length) throw new Stop("One of those files is not on this job.");
  for (const f of files) {
    const o = old.find((x) => x.file_key === `${String(f.filename).toLowerCase()}|${f.size}`);
    if (o?.superseded_at) throw new Stop(`${f.filename} is an old set. Use the latest one.`);
    if (NOT_FOR_SUBS.has(String(o?.category ?? f.category))) throw new Stop(`${f.filename} has Penney's own prices or papers, so it cannot go to a sub.`);
  }
  if (a.estimate_line_item_id) {
    const [line] = await rows(db.from("estimate_line_items").select("id,estimate:estimates!inner(project_id)").eq("id", id(a.estimate_line_item_id, "estimate_line_item_id")).eq("estimate.project_id", String(p.id)));
    if (!line) throw new Stop("That estimate line is not on this job.");
  }
  return { p, subs, files };
}

// ── Splitting a bill ──
async function split(db: SupabaseClient, a: Args) {
  const [bill] = await rows(db.from("invoices").select("id,project_id,vendor_name,invoice_number,amount,quickbooks_id,quickbooks_purchase_id,quickbooks_bill_id").eq("id", id(a.invoice_id, "invoice_id")));
  if (!bill) throw new Stop("That bill could not be found. Look it up with search_bills.");
  if (bill.quickbooks_id || bill.quickbooks_purchase_id || bill.quickbooks_bill_id) throw new Stop("That bill is already in QuickBooks, so it has to be split there.");
  const pieces = (a.pieces as Args[]).map((x) => ({ projectId: id(x.project_id, "project_id"), ...(x.line_item_id ? { lineItemId: id(x.line_item_id, "line_item_id") } : {}), amount: Number(x.amount), ...(text(x.note) ? { note: text(x.note) } : {}) }));
  const cents = (n: unknown) => Math.round(Number(n) * 100);
  const sum = pieces.reduce((n, x) => n + cents(x.amount), 0);
  if (sum !== cents(bill.amount)) throw new Stop(`The pieces add up to ${money(sum / 100)} and the bill is ${money(bill.amount)}.`);
  const lineIds = pieces.flatMap((x) => x.lineItemId ?? []);
  const [jobs, lines] = await Promise.all([
    rows(db.from("projects").select("id,name,project_number").in("id", [...new Set(pieces.map((x) => x.projectId))])),
    lineIds.length ? rows(db.from("estimate_line_items").select("id,description").in("id", lineIds)) : [],
  ]);
  const said = pieces.map((x) => {
    const j = jobs.find((r) => r.id === x.projectId), l = lines.find((r) => r.id === x.lineItemId);
    if (!j || (x.lineItemId && !l)) throw new Stop("A job or budget line in the split could not be found.");
    return `${money(x.amount)}: ${jobName(j)}, ${l ? l.description : "no budget line yet"}${x.note ? ` (${x.note})` : ""}`;
  });
  return { bill, pieces, said };
}

/** The same people the app and the connector show money to. A project manager sees it on their own jobs. */
async function mayUse(name: string, a: Args, { db, who }: AppDeps) {
  const all = ["owner", "precon_manager", "office_admin"].includes(who.role ?? "");
  if (all || !["job_money", "split_bill", "still_open", "make_pdf"].includes(name)) return;
  if (name === "job_money" || (name === "make_pdf" && a.kind !== "change_order")) {
    const [p] = await rows(db.from("projects").select("id,assigned_pm").eq("id", id(a.project_id, "project_id")));
    if (p?.assigned_pm === who.id) return;
  }
  throw new Stop("That is money the app only shows to owners, precon and office admins, or to the project manager on their own job.");
}

const JORGE = ["jbetancur@penneyconstructioninc.com", "jorgebetancurfx@gmail.com"];
const JOB_PMS = ["manderson@penneyconstructioninc.com", "hclick@penneyconstructioninc.com"];
const plainText = (v: unknown) => String(v ?? "").replace(/[,()"\\%*:]/g, "").replace(/_/g, "\\_");
const ownMail = (who: AppDeps["who"]) => [`created_by.eq.${who.id}`, ...(who.email ? [`to_email.ilike.%${plainText(who.email)}%`] : [])];
/**
 * Whose email this person may read, the same as the connector's search_job_emails: owners and Jorge every mailbox, precon
 * and office admins their own and what is filed to a job, Milton and Howie their own and their jobs', others their own.
 * The database itself lets any signed-in person read every email, so this is what keeps it. Null means all.
 */
async function mailScope({ db, who }: Pick<AppDeps, "db" | "who">): Promise<string | null> {
  const email = (who.email ?? "").toLowerCase();
  if (who.role === "owner" || JORGE.includes(email)) return null;
  const may = ownMail(who);
  if (who.role === "precon_manager" || who.role === "office_admin") may.push("project_id.not.is.null");
  else if (JOB_PMS.includes(email)) {
    const jobs = await rows(db.from("projects").select("id,customer:customers(email)").eq("assigned_pm", who.id).limit(1000));
    if (jobs.length) may.push(`project_id.in.(${jobs.map((j) => j.id).join(",")})`);
    for (const c of new Set(jobs.map((j) => plainText((j.customer as Args | null)?.email)).filter((e) => e.includes("@")))) may.push(`from_email.ilike.${c}`, `to_email.ilike.%${c}%`);
  }
  return may.join(",");
}
/** The connector opens any email by its id, so the id is checked here first. Undefined means go ahead. */
export async function mailBlocked(args: Args, d: Pick<AppDeps, "db" | "who">): Promise<Result | undefined> {
  const asked = ([["email_id", "id"], ["gmail_message_id", "gmail_message_id"], ["message_id", "gmail_message_id"]] as const).filter(([k]) => args[k] !== undefined);
  if (!asked.length) return;
  try {
    const scope = await mailScope(d);
    if (scope === null) return;
    for (const [k, col] of asked) {
      const seen = await rows(d.db.from("inbox_emails").select("id").eq(col, String(args[k])).or(scope).limit(1));
      if (!seen.length) return bad("That email is in someone else's mailbox, so it cannot be opened here.");
    }
  } catch (e) { if (e instanceof Stop) return bad(e.message); throw e; }
}

/** What the person reads before they say yes, taken from the app and not from the assistant. */
export async function appCard(callId: string, name: string, a: Args, d: AppDeps): Promise<Card> {
  const card = (title: string, button: string, r: (Row | undefined | false)[], warning?: string): Card => ({ id: callId, tool: name, title, rows: r.filter((x): x is Row => Boolean(x && x.value)), button, ...(warning ? { warning } : {}) });
  try {
    await mayUse(name, a, d);
    if (name === "calendar_event") {
      const old = a.action === "add" ? undefined : await calendar(d.app, `${eventUrl(a.event_id)}?timeZone=${ZONE}`);
      const guests = old ? others(old).map((x) => x.email) : [];
      const repeats = old?.recurringEventId ? "This is one of a repeating event. Only this one changes." : undefined;
      if (a.action === "remove") return card("Remove this from your calendar?", "Remove it", [{ label: "Event", value: old!.summary ?? "(no title)" }, { label: "When", value: spokenOld(old!) }, guests.length > 0 && { label: "Google tells", value: guests.join("\n") }], repeats);
      const now = a.guests !== undefined ? list(a.guests) : guests;
      await known(d.db, list(a.guests).filter((g) => !guests.some((x) => x.toLowerCase() === g.toLowerCase())));
      const body = eventBody(a, old);
      const at = spoken(body);
      return card(old ? "Change this event?" : "Add this and invite them?", old ? "Change it" : "Send invite", [
        { label: "Event", value: old && body.summary && body.summary !== old.summary ? `${old.summary}\nto ${body.summary}` : (body.summary ?? old?.summary ?? "(no title)") },
        { label: "When", value: old ? (at ? `${spokenOld(old)}\nto ${at}` : spokenOld(old)) : at! },
        { label: "Where", value: String(a.location ?? old?.location ?? "") }, a.notes !== undefined && { label: "Notes", value: String(a.notes) },
        now.length > 0 && { label: old ? "Guests" : "Google invites", value: now.join("\n") },
        a.guests !== undefined && guests.some((g) => !now.some((n) => n.toLowerCase() === g.toLowerCase())) && { label: "Taken off", value: guests.filter((g) => !now.some((n) => n.toLowerCase() === g.toLowerCase())).join("\n") },
      ], repeats);
    }
    if (name === "confirm_schedule_item" || name === "notify_schedule_item") {
      const confirm = name === "confirm_schedule_item";
      const [p, { item, on }] = await Promise.all([job(d.db, a.project_id), scheduled(d.db, a)]);
      if (confirm && item.is_confirmed) throw new Stop("It is already confirmed. If something changed use notify_schedule_item.");
      if (!confirm && !item.is_confirmed) throw new Stop("It is not confirmed yet, so nobody was told about it. Use confirm_schedule_item.");
      if (!on.length) throw new Stop("Nobody is on it. Put a crew member or sub on it first.");
      if (confirm && !item.estimate_line_item_id) throw new Stop("It needs a budget line first. Set estimate_line_item_id with update_schedule_item.");
      const has = on.filter((x) => x.email), not = on.filter((x) => !x.email);
      return card(confirm ? "Confirm it and tell them?" : "Tell them it changed?", confirm ? "Confirm and send" : "Send it", [
        { label: "Job", value: jobName(p) }, { label: "Work", value: item.name }, { label: "When", value: span(item.start_date, item.end_date) },
        !confirm && { label: "What changed", value: list(a.changes).join("\n") }, confirm && !!item.notes && on.some((x) => x.email && item.assigned_employee_ids?.includes(x.id)) && { label: "Notes the crew will read", value: item.notes },
        { label: "Emails", value: has.map((x) => `${x.name} (${x.email})`).join("\n") }, !!a.confirmed_with && { label: "Confirmed with", value: String(a.confirmed_with) }, { label: "Copied", value: "Jorge and Ryan" },
      ], not.length ? `No email in the app for ${not.map((x) => x.name).join(", ")}, so they will not get one.` : undefined);
    }
    if (name === "send_bids") {
      const { p, subs, files } = await bid(d.db, a);
      return card(subs.length > 1 ? `Send this to ${subs.length} subs?` : "Send this to the sub?", "Send it", [
        { label: "Job", value: jobName(p) }, { label: "Trade", value: String(a.trade) }, { label: "Separate email to each", value: subs.map((s) => `${s.company_name} (${s.email})`).join("\n") },
        !!a.due_date && { label: "Price due", value: long(String(a.due_date)) }, { label: "Subject", value: String(a.subject) }, { label: "Message", value: String(a.body).replaceAll("{{contactName}}", "(their name)") },
        { label: "Attached", value: files.map((f) => f.filename).join("\n") },
      ]);
    }
    if (name === "split_bill") {
      const { bill, said } = await split(d.db, a);
      return card("Split this bill?", "Split it", [{ label: "Bill", value: [bill.vendor_name, bill.invoice_number, money(bill.amount)].filter(Boolean).join(", ") }, { label: "Into", value: said.join("\n") }]);
    }
    throw new Stop("There is nothing to show for that.");
  } catch (e) { if (e instanceof Stop) throw new NoCard(`${e.message} Nothing was done.`); throw e; }
}

export async function runApp(name: string, a: Args, d: AppDeps): Promise<Result> {
  try { await mayUse(name, a, d); return await run(name, a, d); }
  catch (e) { if (e instanceof Stop) return bad(e.message); throw e; }
}
async function run(name: string, a: Args, { app, db, who }: AppDeps): Promise<Result> {
  switch (name) {
    case "search_emails": {
      const words = (v: unknown) => String(v ?? "").replace(/[,()"\\%*:]/g, " ").split(/\s+/).filter(Boolean).slice(0, 8).map((w) => w.replace(/_/g, "\\_"));
      const any = (cols: string[], w: string) => cols.map((c) => `${c}.ilike.%${w}%`).join(",");
      const limit = Math.min(Number(a.limit) || 20, 50);
      let q = db.from("inbox_emails").select("id,date,subject,from_name,from_email,to_name,to_email,snippet,is_processed,is_dismissed,project_id,attachments,project:projects!inbox_emails_project_id_fkey(name,project_number)").order("date", { ascending: false }).limit(limit);
      for (const w of words(a.query)) q = q.or(any(["subject", "from_name", "from_email", "to_name", "to_email", "snippet"], w));
      for (const w of words(a.person)) q = q.or(any(["from_name", "from_email", "to_name", "to_email"], w));
      if (a.project_id) q = q.eq("project_id", id(a.project_id, "project_id"));
      if (a.from_date) q = q.gte("date", `${date(a.from_date)}T05:00:00Z`);
      if (a.to_date) q = q.lt("date", `${shift(date(a.to_date), 1)}T05:00:00Z`);
      // The saved direction is not reliable; who it came from is.
      if (a.way === "sent") q = q.ilike("from_email", `%@${OURS}%`);
      if (a.way === "received") q = q.not("from_email", "ilike", `%@${OURS}%`);
      // created_by is the mailbox it was read from. mailbox_ids stopped being filled in, so it is not used.
      if (a.mine) q = q.or(ownMail(who).join(","));
      const scope = await mailScope({ db, who });
      if (scope !== null) q = q.or(scope);
      if (a.open_only) q = q.eq("is_processed", false).eq("is_dismissed", false);
      const found = await rows(q);
      return good({ count: found.length, ...(found.length === limit ? { more: "There may be more. Narrow it or raise limit." } : {}), emails: found.map((e) => ({
        email_id: e.id, date: e.date, way: String(e.from_email ?? "").toLowerCase().includes(OURS) ? "sent" : "received", from: `${e.from_name ?? ""} <${e.from_email ?? ""}>`, to: e.to_email, subject: e.subject, start: String(e.snippet ?? "").slice(0, 200),
        ...(e.project ? { job: jobName(e.project as Args), project_id: e.project_id } : {}), ...(Array.isArray(e.attachments) && e.attachments.length ? { files: (e.attachments as Args[]).map((f) => f.filename) } : {}), done: Boolean(e.is_processed || e.is_dismissed),
      })) });
    }
    case "sort_emails": {
      const ids = list(a.email_ids).map((x) => id(x, "email_id"));
      const patch = { ...(a.mark === "done" ? { is_processed: true, is_dismissed: false } : a.mark === "clear" ? { is_dismissed: true, is_processed: false } : a.mark === "reopen" ? { is_processed: false, is_dismissed: false } : {}), ...(a.project_id ? { project_id: String((await job(db, a.project_id)).id) } : {}) };
      if (!ids.length || ids.length > 100 || !Object.keys(patch).length) return bad("Say which emails (up to 100) and what to do with them.");
      const scope = a.mark ? ownMail(who).join(",") : await mailScope({ db, who });
      const seen = scope === null ? ids : (await rows(db.from("inbox_emails").select("id").in("id", ids).or(scope))).map((e) => String(e.id));
      if (seen.length !== new Set(ids).size) return bad("Some of those emails are in someone else's mailbox. Nothing was changed.");
      const done = await rows(db.from("inbox_emails").update(patch).in("id", ids).select("id"));
      return done.length === ids.length ? good({ changed: done.length }) : bad(`Only ${done.length} of ${ids.length} emails could be changed.`);
    }
    case "read_calendar": {
      const from = date(a.from_date), to = date(a.to_date);
      if (to < from || shift(from, 93) < to) return bad("Give a start and an end date, up to three months.");
      const events = await between(app, from, to);
      return good({ count: events.length, events: events.map((e) => ({ event_id: e.id, title: e.summary ?? "(no title)", ...when(e), ...(e.location ? { where: e.location } : {}), ...(e.description ? { notes: e.description.slice(0, 300) } : {}), ...(others(e).length ? { guests: others(e).map((g) => `${g.email} (${g.responseStatus ?? "no answer"})`) } : {}), ...(e.recurringEventId ? { repeats: true } : {}) })) });
    }
    case "calendar_event": {
      if (a.action === "add") {
        await known(db, list(a.guests));
        const body = eventBody(a);
        const from = body.start!.dateTime, until = body.end!.dateTime, on = from.slice(0, 10);
        const clash = (await between(app, on, until.slice(0, 10))).filter((e) => e.start?.dateTime && e.start.dateTime.slice(0, 19) < until && e.end!.dateTime!.slice(0, 19) > from);
        const made = await calendar(app, `${CAL}?sendUpdates=all`, { method: "POST", body: JSON.stringify(body) });
        return good({ added: true, event_id: made.id, when: spoken(body), ...(clash.length ? { same_time_as: clash.map((e) => `${e.summary ?? "(no title)"}, ${spokenOld(e)}`) } : {}) });
      }
      const url = eventUrl(a.event_id);
      if (a.action === "remove") { await calendar(app, `${url}?sendUpdates=all`, { method: "DELETE" }); return good({ removed: true }); }
      const old = await calendar(app, `${url}?timeZone=${ZONE}`);
      const body = eventBody(a, old);
      if (!Object.keys(body).length) return bad("Say what to change.");
      await known(db, list(a.guests).filter((g) => !old.attendees?.some((x) => x.email.toLowerCase() === g.toLowerCase())));
      await calendar(app, `${url}?sendUpdates=all`, { method: "PATCH", body: JSON.stringify(body) });
      return good({ changed: true, when: spoken(body) ?? spokenOld(old) });
    }
    case "read_schedule": {
      const from = date(a.from_date), to = date(a.to_date), LIMIT = 300;
      let q = db.from("schedule_phases").select("id,project_id,name,start_date,end_date,status,is_confirmed,phase_scope,notes,estimate_line_item_id,assigned_employee_ids,assigned_sub_ids,project:projects(name,project_number)").lte("start_date", to).gte("end_date", from).order("start_date").limit(LIMIT);
      if (a.project_id) q = q.eq("project_id", id(a.project_id, "project_id"));
      if (a.scope) q = q.eq("phase_scope", String(a.scope));
      const items = await rows<Item>(q);
      const names = await people(db, items);
      const who = (ids?: string[] | null) => (ids ?? []).map((x) => names.get(x)?.name ?? "(unknown)");
      return good({ count: items.length, ...(items.length === LIMIT ? { more: "Cut off. Ask for fewer days or one job." } : {}), items: items.map((i) => ({ schedule_item_id: i.id, project_id: i.project_id, job: jobName(i.project), work: i.name, start: i.start_date, end: i.end_date, status: i.status, confirmed: i.is_confirmed, scope: i.phase_scope, crew: who(i.assigned_employee_ids), subs: who(i.assigned_sub_ids), ...(i.estimate_line_item_id ? {} : { budget_line: "none" }), ...(i.notes ? { notes: i.notes.slice(0, 200) } : {}) })) });
    }
    case "confirm_schedule_item": {
      const { item } = await scheduled(db, a);
      if (item.is_confirmed) return bad("It is already confirmed.");
      const r = await app.confirm(item.id, item.project_id, text(a.confirmed_with));
      return r.error ? bad(r.error) : good({ confirmed: true, told: toldText(r.notify) });
    }
    case "notify_schedule_item": {
      const { item } = await scheduled(db, a);
      if (!item.is_confirmed) return bad("It is not confirmed.");
      const t = await app.tell(item.id, list(a.changes).slice(0, 10));
      return t.error || !t.emailed.length ? bad(toldText(t)) : good({ told: toldText(t) });
    }
    case "send_bids": {
      const { p, subs, files } = await bid(db, a);
      const [pkg] = await rows(db.from("bid_packages").insert({ project_id: p.id, name: `${a.trade} bid`, trade: a.trade, scope_of_work: a.scope, due_date: a.due_date ?? null, estimate_line_item_id: a.estimate_line_item_id ?? null, status: "draft", created_by: who.id }).select("id"));
      await rows(db.from("subcontractor_bids").insert(subs.map((s) => ({ bid_package_id: pkg.id, subcontractor_id: s.id, estimate_line_item_id: a.estimate_line_item_id ?? null, status: "invited" }))).select("id"));
      const r = await app.sendBids({ bidPackageId: pkg.id, customSubject: a.subject, customBody: a.body, onlySelected: true, selectedFiles: files.map((f) => ({ filename: f.filename, storage_path: f.storage_path, bucket: "project-files" })) });
      const went = (r.results ?? []).filter((x) => x.success).map((x) => x.name), not = subs.map((s) => String(s.company_name)).filter((n) => !went.includes(n));
      if (!went.length) return bad(`Nothing was sent. The bid is saved on the job as a draft. ${r.error ?? r.results?.[0]?.error ?? ""}`.trim());
      return not.length ? bad(`Sent to ${went.join(", ")}. NOT sent to ${not.join(", ")}: ${r.results?.find((x) => !x.success)?.error ?? "unknown reason"}. Do not send again to the ones that went.`) : good({ sent_to: went, bid_package_id: pkg.id });
    }
    case "split_bill": {
      const { bill, pieces, said } = await split(db, a);
      const r = await app.split(String(bill.id), pieces);
      return r.error ? bad(r.error) : good({ split: said });
    }
    case "job_money": {
      const p = await job(db, a.project_id);
      const [sum, lines] = await Promise.all([db.rpc("get_project_financials", { p_project_id: p.id }), rows(db.from("budget_vs_actual").select("line_item_id,description,section,budgeted_cost,budgeted_price,actual_invoiced,variance,is_section_header,closed_at").eq("project_id", String(p.id)).order("sort_order"))]);
      if (sum.error) return bad(`The app could not add it up: ${sum.error.message}`);
      return good({ job: jobName(p), totals: sum.data, budget_lines: lines.filter((l) => !l.is_section_header).map((l) => ({ line_item_id: l.line_item_id, line: l.description, section: l.section, our_cost_budget: l.budgeted_cost, client_price: l.budgeted_price, spent: l.actual_invoiced, left: l.variance, ...(l.closed_at ? { closed: true } : {}) })) });
    }
    case "still_open": {
      const LIMIT = 200;
      if (a.kind === "bids_not_back") {
        const b = await rows(db.from("subcontractor_bids").select("id,sent_at,status,amount,sub:subcontractors(company_name),package:bid_packages(trade,name,due_date,project:projects(id,name,project_number,status))").eq("status", "invited").is("amount", null).not("sent_at", "is", null).order("sent_at", { ascending: false }).limit(LIMIT));
        return good({ count: b.length, bids: b.map((x) => { const p = x.package as Args | null, j = p?.project as Args | null; return { sub: (x.sub as Args | null)?.company_name, trade: p?.trade ?? p?.name, sent: String(x.sent_at).slice(0, 10), due: p?.due_date, job: jobName(j), project_id: j?.id, job_status: j?.status }; }) });
      }
      const c = await rows(db.from("change_orders").select("id,change_order_number,title,status,price_impact,sent_to_client_at,client_viewed_at,attachment_storage_path,created_at,project:projects(id,name,project_number,status)").eq("status", a.kind === "change_orders_not_sent" ? "draft" : "submitted").is("client_signed_at", null).order("created_at", { ascending: false }).limit(LIMIT));
      return good({ count: c.length, change_orders: c.map((x) => { const j = x.project as Args | null; return { change_order_id: x.id, number: x.change_order_number, title: x.title, price: x.price_impact, made: String(x.created_at).slice(0, 10), sent: x.sent_to_client_at ? String(x.sent_to_client_at).slice(0, 10) : "no", opened_by_client: Boolean(x.client_viewed_at), job: jobName(j), project_id: j?.id, job_status: j?.status }; }) });
    }
    case "make_pdf": {
      if (a.kind === "change_order") {
        const [co] = await rows(db.from("change_orders").select("id,title").eq("id", id(a.change_order_id, "change_order_id")));
        return co ? good({ link: `/api/generate-change-order?changeOrderId=${co.id}`, name: co.title }) : bad("That change order could not be found.");
      }
      const p = await job(db, a.project_id);
      return good({ name: jobName(p), link: a.kind === "money_report" ? `/api/generate-financial-report?projectId=${p.id}` : `/api/generate-proposal-pdf?projectId=${p.id}${a.estimate_id ? `&estimateId=${id(a.estimate_id, "estimate_id")}` : ""}` });
    }
  }
  return bad("There is no such tool.");
}
