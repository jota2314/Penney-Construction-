import type { SupabaseClient } from "@supabase/supabase-js";
import type { Card } from "./types";
import { plain } from "./policy";

/** The card could not be made honestly, so nothing is offered. The message goes back to the assistant. */
export class NoCard extends Error {}
type Args = Record<string, unknown>;
type Row = Card["rows"][number];

const TABLES: Record<string, string> = {
  project_id: "projects", estimate_id: "estimates", change_order_id: "change_orders", invoice_id: "client_invoices",
  receipt_id: "payments_received", customer_id: "customers", order_id: "material_orders", invoice_ids: "invoices", assigned_pm: "profiles", assigned_estimator: "profiles",
};
const NAMES: Record<string, string> = {
  project_id: "Job", estimate_id: "Estimate", change_order_id: "Change order", invoice_id: "Invoice", receipt_id: "Payment", customer_id: "Client",
  order_id: "Order", invoice_ids: "Bill", to_emails: "To", cc_emails: "CC", bcc_emails: "BCC", body: "Message", price_impact: "Client price", cost_impact: "Our cost",
};
const MONEY = /(amount|total|price|cost|value|balance|paid|rate|budget|deposit|retainage)(?!.*(?:date|by|at|count|pct|percent))/i;
/** Bookkeeping between the assistant and the connector, not something to read before saying yes. */
const HIDE = /^(next|next_step|preview|preview_code|authorized|success|ready_to_send|approved|removed|deleted|saved|recorded|awarded|sent|ok|preview_id|draft_id|staged_path|updated_at|created_at|expected_updated_at)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const label = (k: string) => NAMES[k] ?? (k[0].toUpperCase() + k.slice(1)).replace(/_/g, " ");
const dollars = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
function show(k: string, v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return MONEY.test(k) ? dollars(v) : String(v);
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(`${s}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  return UUID.test(s) ? null : s;
}
const single = (v: unknown) => v === null || typeof v !== "object";

/** Any answer from the connector as rows a person can read. Ids are left out; everything else stays. */
export function rowsOf(value: unknown, under = ""): Row[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const rows: Row[] = [];
  for (const [k, v] of Object.entries(value)) {
    if (HIDE.test(k)) continue;
    const name = under ? `${under}: ${label(k).toLowerCase()}` : label(k);
    if (single(v)) { const s = show(k, v); if (s) rows.push({ label: name, value: s }); }
    else if (Array.isArray(v)) {
      const lines = v.map((item) => single(item) ? show(k, item)
        : Object.entries(item as Args).filter(([ik, iv]) => single(iv) && !HIDE.test(ik)).map(([ik, iv]) => { const s = show(ik, iv); return s && (typeof iv === "string" ? s : `${label(ik).toLowerCase()} ${s}`); }).filter(Boolean).join(", "))
        .filter(Boolean);
      if (lines.length) rows.push({ label: name, value: lines.join("\n") });
    } else rows.push(...rowsOf(v, under ? `${under} ${label(k).toLowerCase()}` : label(k)));
  }
  return rows;
}

/** The same thing said twice is shown once, and "Payment: amount" is just "Amount" unless there are two amounts. */
function tidy(rows: Row[]): Row[] {
  const once = rows.filter((r, i) => !rows.slice(0, i).some((b) => b.value === r.value && b.label.split(": ").pop()!.toLowerCase() === r.label.split(": ").pop()!.toLowerCase()));
  const short = (r: Row) => { const s = r.label.split(": ").pop()!; return s[0].toUpperCase() + s.slice(1); };
  return once.map((r) => (once.filter((o) => short(o) === short(r)).length === 1 ? { ...r, label: short(r) } : r));
}

function called(row: Args): string {
  const pick = (...ks: string[]) => ks.map((k) => row[k]).filter((v) => typeof v === "string" || typeof v === "number").map(String);
  const words = [...pick("project_number", "invoice_number", "order_number", "co_number", "number"), ...pick("name", "title", "full_name", "company_name", "vendor_name").slice(0, 1)];
  if (!words.length) words.push(...pick("first_name", "last_name", "description", "payer_name").slice(0, 2));
  const money = ["amount", "total", "total_price"].map((k) => row[k]).find((v) => v !== null && v !== undefined && Number.isFinite(Number(v)));
  return [words.join(" "), money === undefined ? "" : dollars(Number(money))].filter(Boolean).join(", ") || "(no name)";
}

/** Who and what the ids in the request are. One that cannot be found stops the card. */
async function names(args: Args, db: SupabaseClient): Promise<Row[]> {
  const rows: Row[] = [];
  for (const [k, v] of Object.entries(args)) {
    const table = TABLES[k];
    const ids = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string" && UUID.test(x));
    if (!table || !ids.length) continue;
    const { data, error } = await db.from(table).select("*").in("id", ids);
    if (error || (data ?? []).length !== new Set(ids).size) throw new NoCard(`${label(k)} could not be found in the app with that id. Look it up again; nothing was done.`);
    rows.push({ label: label(k), value: (data as Args[]).map(called).join("\n") });
  }
  return rows;
}

async function email(id: unknown, db: SupabaseClient): Promise<Row[]> {
  const { data } = await db.from("email_drafts").select("*").eq("id", String(id)).maybeSingle();
  if (!data) throw new NoCard("That draft could not be found. Write the email again first; nothing was sent.");
  if (data.status !== "draft") throw new NoCard(data.status === "sent" ? "That email was already sent." : `That draft is ${data.status}, so it cannot be sent.`);
  const files: string[] = [];
  if (data.file_ids?.length) {
    const { data: f } = await db.from("project_files").select("filename").in("id", data.file_ids);
    if (!f || f.length !== data.file_ids.length) throw new NoCard("One of the attached files could not be found. Nothing was sent.");
    files.push(...f.map((x) => String(x.filename)));
  }
  for (const p of data.attachment_paths ?? []) files.push(String(p).split("/").pop()!.replace(/^\d{10,}_(?:[0-9a-f]{12}_)?/, ""));
  return [
    { label: "To", value: (data.to_emails ?? []).join(", ") },
    ...(data.cc_emails?.length ? [{ label: "CC", value: data.cc_emails.join(", ") }] : []),
    ...(data.bcc_emails?.length ? [{ label: "BCC", value: data.bcc_emails.join(", ") }] : []),
    { label: "Subject", value: String(data.subject ?? "") }, { label: "Message", value: String(data.body ?? "") },
    ...(files.length ? [{ label: "Attached", value: files.join("\n") }] : []),
  ];
}

const BUTTON: Record<string, string> = { send_email: "Send it", send_contract: "Send it", send_change_order: "Send it", send_client_invoice: "Send it", delete_record: "Delete it", delete_hours: "Delete it", delete_schedule_item: "Delete it", approve_bill_for_pay: "Approve it", file_bill: "File it", record_client_payment: "Record it" };

/** seen: what the connector itself said would happen, when the tool can show that first. */
export async function cardFor(id: string, tool: string, args: Args, db: SupabaseClient, seen?: string): Promise<Card> {
  let rows: Row[];
  let warning: string | undefined;
  if (args.draft_id && (tool === "send_email" || tool === "send_contract")) {
    rows = [...await names(args, db), ...await email(args.draft_id, db)];
    if (args.expected_total) rows.push({ label: "Contract total", value: dollars(Number(args.expected_total)) });
  } else {
    rows = await names(args, db);
    let shown: unknown = null;
    if (seen) try { shown = JSON.parse(seen); } catch { rows.push({ label: "What will happen", value: seen }); }
    const rest = Object.fromEntries(Object.entries(args).filter(([k]) => !(k in TABLES)));
    const more = shown ? rowsOf(shown) : [];
    rows.push(...(more.length ? more : seen && !shown ? [] : rowsOf(rest)));
    const blockers = (shown as { blockers?: unknown[] } | null)?.blockers;
    if (blockers?.length) throw new NoCard(`It is not ready: ${blockers.map((b) => single(b) ? String(b) : JSON.stringify(b)).join("; ")}`);
    if (!rows.length) throw new NoCard("There is nothing to show the person for this. Look it up first; nothing was done.");
    // Something the request names that nobody could put a name to: say so instead of hiding it.
    if (!seen && Object.entries(rest).some(([k, v]) => !HIDE.test(k) && typeof v === "string" && UUID.test(v))) warning = "I could not look up the name of one item here. Check it before you say yes.";
  }
  return { id, tool, title: tool === "send_email" ? "Send this email?" : `${plain(tool)}?`, rows: tidy(rows), button: BUTTON[tool] ?? "Do it", ...(warning ? { warning } : {}) };
}
