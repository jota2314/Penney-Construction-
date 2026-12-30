import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { callTool } from "../../src/lib/robot/connector";
import { appCard, appEffect, mailBlocked, runApp, type AppDeps } from "../../src/lib/robot/app-tools";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
type R = Record<string, unknown>;
let scopes: string[] = [], hidden = false;
let T: Record<string, R[]>, sent: { url: string; method: string; body?: R }[], acts: unknown[][], event: R | null, bids: R;
const like = (v: unknown, p: string) => new RegExp(`^${p.replace(/\\(.)/g, "$1").replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*")}$`, "i").test(String(v ?? ""));
/** Just enough of the database to run the tools against. */
function table(name: string) {
  let out = [...(T[name] ?? [])], patch: R | null = null;
  const q: R = {
    select: () => q, order: () => q, is: () => q, limit: (n: number) => { out = out.slice(0, n); return q; }, contains: () => q, or: (f: string) => { scopes.push(f); if (hidden) out = []; return q; }, not: () => q,
    eq: (k: string, v: unknown) => { if (!k.includes(".")) out = out.filter((r) => r[k] === v); return q; },
    in: (k: string, v: unknown[]) => { out = out.filter((r) => v.includes(r[k])); return q; },
    ilike: (k: string, v: string) => { out = out.filter((r) => like(r[k], v)); return q; },
    lte: () => q, gte: () => q, lt: () => q,
    insert: (r: R | R[]) => { out = [r].flat().map((x, i) => ({ id: U(900 + i), ...x })); acts.push(["insert", name, out]); return q; },
    update: (r: R) => { patch = r; return q; },
    then: (ok: (v: unknown) => void) => { if (patch) acts.push(["update", name, patch, out.length]); ok({ data: out, error: null }); },
  };
  return q;
}
const google = async (url: string, init?: RequestInit) => {
  sent.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
  if (init?.method === "DELETE") return new Response(null, { status: 204 });
  if (init?.method) return Response.json({ id: "made123" });
  return event ? Response.json(/events\/\w/.test(url) ? event : { items: [event] }) : Response.json({}, { status: 404 });
};
const d = { db: { from: table }, who: { id: U(1), role: "owner" }, app: {
  google, confirm: async (...a: unknown[]) => { acts.push(["confirm", ...a]); return { error: null, notify: { emailed: ["Al"], skipped: [], pushed: 0 } }; },
  tell: async (...a: unknown[]) => { acts.push(["tell", ...a]); return { emailed: [], skipped: [], error: "No Gmail token" }; },
  split: async (...a: unknown[]) => { acts.push(["split", ...a]); return {}; },
  sendBids: async (b: R) => { acts.push(["send", b]); return bids; },
} } as unknown as AppDeps;
const writes = () => sent.filter((s) => s.method !== "GET");
const said = (c: { rows: { label: string; value: string }[] }) => Object.fromEntries(c.rows.map((r) => [r.label, r.value]));
beforeEach(() => {
  scopes = []; hidden = false;
  sent = []; acts = []; bids = { sent: 2, results: [{ name: "Ace", success: true }, { name: "Bolt", success: true }] };
  event = { id: "abcde1", summary: "Walk", start: { dateTime: "2027-01-05T10:00:00-05:00" }, end: { dateTime: "2027-01-05T11:30:00-05:00" }, attendees: [{ email: "me@p.com", self: true }, { email: "Ann@x.com", responseStatus: "accepted" }] };
  T = {
    projects: [{ id: U(10), name: "Test", project_number: "PC-1" }], customers: [{ id: U(11), email: "Ann@x.com" }],
    subcontractors: [{ id: U(21), company_name: "Ace", email: "ace@x.com", is_active: true }, { id: U(22), company_name: "Bolt", email: "bolt@x.com", is_active: true }, { id: U(23), company_name: "NoMail", email: null, is_active: true }],
    employees: [{ id: U(31), first_name: "Al", last_name: "", email: "al@x.com" }, { id: U(32), first_name: "Bo", last_name: "", email: null }],
    schedule_phases: [{ id: U(41), project_id: U(10), name: "Demo", start_date: "2027-01-04", end_date: "2027-01-05", is_confirmed: false, estimate_line_item_id: U(5), assigned_employee_ids: [U(31), U(32)] }, { id: U(42), project_id: U(10), name: "Tile", start_date: "2027-01-06", end_date: "2027-01-06", is_confirmed: true, assigned_sub_ids: [U(21)] }],
    project_files: [{ id: U(51), project_id: U(10), filename: "Plans-R2.pdf", size: 5, category: "construction_drawings", storage_path: "a" }, { id: U(52), project_id: U(10), filename: "Plans-R1.pdf", size: 4, category: "construction_drawings", storage_path: "b" }, { id: U(53), project_id: U(10), filename: "Estimate.pdf", size: 3, category: "estimates", storage_path: "c" }],
    project_file_overrides: [{ project_id: U(10), file_key: "plans-r1.pdf|4", superseded_at: "2026-01-01" }],
    invoices: [{ id: U(61), project_id: U(10), vendor_name: "Moynihan", amount: 100.1 }, { id: U(62), amount: 50, quickbooks_id: "7" }], estimate_line_items: [{ id: U(5), description: "Framing" }],
    inbox_emails: [{ id: U(71) }],
  };
});

test("only a new event of their own goes in without a tap", () => {
  assert.equal(appEffect("calendar_event", { action: "add" }), "do");
  assert.equal(appEffect("calendar_event", { action: "add", guests: ["a@b.co"] }), "ask");
  assert.equal(appEffect("calendar_event", { action: "change" }), "ask");
  assert.equal(appEffect("calendar_event", { action: "remove" }), "ask");
  for (const n of ["confirm_schedule_item", "notify_schedule_item", "send_bids", "split_bill", "something_new"]) assert.equal(appEffect(n, {}), "ask");
});
test("calendar: adds in Eastern time, one hour, and says what else is then", async () => {
  const r = await runApp("calendar_event", { action: "add", title: "Visit", date: "2027-01-05", start_time: "11:00" }, d);
  assert.ok(r.ok);
  assert.deepEqual(writes()[0].body!.end, { dateTime: "2027-01-05T12:00:00", timeZone: "America/New_York" });
  assert.match(r.text, /same_time_as.*Walk/);
  assert.ok((await runApp("calendar_event", { action: "add", title: "Late", date: "2027-12-31", start_time: "23:30" }, d)).ok);
  assert.equal((writes()[1].body!.end as R).dateTime, "2028-01-01T00:30:00");
});
test("calendar: bad dates, guessed guests and Google errors change nothing", async () => {
  for (const a of [{ date: "2027-02-30", start_time: "10:00" }, { date: "2027-02-03", start_time: "25:00" }, { date: "2027-02-03", start_time: "10:00", end_time: "09:00" }, { date: "2027-02-03", start_time: "10:00", guests: ["who@knows.com"] }]) {
    assert.equal((await runApp("calendar_event", { action: "add", title: "X", ...a }, d)).ok, false);
  }
  assert.equal(writes().length, 0);
  const down = { ...d, app: { ...d.app, google: async () => { throw new Error("no token"); } } };
  assert.match((await runApp("read_calendar", { from_date: "2027-01-01", to_date: "2027-01-02" }, down)).error!, /sign out and back in/);
});
test("calendar: moving keeps the length and the guests, and the card shows both", async () => {
  const a = { action: "change", event_id: "abcde1", date: "2027-01-07", start_time: "14:00" };
  const c = said(await appCard("1", "calendar_event", a, d));
  assert.equal(c.When, "Tuesday, Jan 5, 2027, 10:00 AM to 11:30 AM\nto Thursday, Jan 7, 2027, 2:00 PM to 3:30 PM");
  assert.equal(c.Guests, "Ann@x.com");
  assert.equal(writes().length, 0);
  await runApp("calendar_event", a, d);
  assert.equal(writes()[0].method, "PATCH");
  assert.match(writes()[0].url, /sendUpdates=all/);
  assert.equal(writes()[0].body!.attendees, undefined);
  event = null;
  await assert.rejects(appCard("1", "calendar_event", { action: "remove", event_id: "gone12" }, d), /not on the calendar/);
});
test("schedule: the card names who is emailed and who has no email", async () => {
  const c = await appCard("1", "confirm_schedule_item", { schedule_item_id: U(41), project_id: U(10) }, d);
  assert.equal(said(c).Emails, "Al (al@x.com)");
  assert.match(c.warning!, /Bo/);
  assert.equal(acts.length, 0);
  assert.ok((await runApp("confirm_schedule_item", { schedule_item_id: U(41), project_id: U(10) }, d)).ok);
  await assert.rejects(appCard("1", "confirm_schedule_item", { schedule_item_id: U(42), project_id: U(10) }, d), /already confirmed/);
  await assert.rejects(appCard("1", "notify_schedule_item", { schedule_item_id: U(41), project_id: U(10), changes: ["x"] }, d), /not confirmed/);
});
test("schedule: emails that did not go out are never called sent", async () => {
  const r = await runApp("notify_schedule_item", { schedule_item_id: U(42), project_id: U(10), changes: ["Moved"] }, d);
  assert.equal(r.ok, false);
  assert.match(r.error!, /did not go out/);
});
const BID = { project_id: U(10), trade: "Tile", scope: "All tile", subcontractor_ids: [U(21), U(22)], file_ids: [U(51)], subject: "Tile price", body: "Hi {{contactName}}" };
test("bids: the card shows every sub, the message and the files; nothing is made before the tap", async () => {
  const c = said(await appCard("1", "send_bids", BID, d));
  assert.match(c["Separate email to each"], /ace@x\.com[\s\S]*bolt@x\.com/);
  assert.equal(c.Attached, "Plans-R2.pdf");
  assert.equal(acts.length, 0);
});
test("bids: old drawings, our own estimate, no drawings or a sub with no email stop it", async () => {
  for (const [a, why] of [[{ file_ids: [U(52)] }, /old set/], [{ file_ids: [U(53)] }, /own prices/], [{ file_ids: [] }, /drawings/], [{ subcontractor_ids: [U(23)] }, /NoMail/]] as const) await assert.rejects(appCard("1", "send_bids", { ...BID, ...a }, d), why);
});
test("bids: says exactly who did not get it", async () => {
  bids = { results: [{ name: "Ace", success: true }, { name: "Bolt", success: false, error: "bounced" }] };
  assert.match((await runApp("send_bids", BID, d)).error!, /Sent to Ace\. NOT sent to Bolt/);
  bids = { error: "Not authenticated" };
  assert.match((await runApp("send_bids", BID, d)).error!, /Nothing was sent/);
});
test("splitting: to the penny, and not once it is in QuickBooks", async () => {
  const pieces = (x: number, y: number) => [{ project_id: U(10), line_item_id: U(5), amount: x }, { project_id: U(10), amount: y }];
  assert.match(said(await appCard("1", "split_bill", { invoice_id: U(61), pieces: pieces(60.05, 40.05) }, d)).Into, /\$60\.05: PC-1 Test, Framing/);
  await assert.rejects(appCard("1", "split_bill", { invoice_id: U(61), pieces: pieces(60, 40) }, d), /add up to \$100\.00/);
  await assert.rejects(appCard("1", "split_bill", { invoice_id: U(62), pieces: pieces(25, 25) }, d), /QuickBooks/);
  assert.equal(acts.length, 0);
});
test("emails: only says done for the ones it changed", async () => {
  assert.ok((await runApp("sort_emails", { email_ids: [U(71)], mark: "done" }, d)).ok);
  assert.equal((await runApp("sort_emails", { email_ids: [U(71), U(72)], mark: "done" }, d)).ok, false);
});
test("money: a project manager gets it on their own job only", async () => {
  const pm = { ...d, who: { id: U(9), role: "project_manager" } };
  for (const n of ["job_money", "make_pdf", "still_open"]) assert.match((await runApp(n, { project_id: U(10), kind: "proposal" }, pm)).error!, /only shows/);
  await assert.rejects(appCard("1", "split_bill", { invoice_id: U(61), pieces: [] }, pm), /only shows/);
  T.projects[0].assigned_pm = U(9);
  assert.ok((await runApp("make_pdf", { project_id: U(10), kind: "proposal" }, pm)).ok);
});
test("a login check that stalled is asked again; any other failure is not", async () => {
  const real = globalThis.fetch;
  let calls = 0, say = "Error: Could not check your Penney login. Nothing was changed.";
  globalThis.fetch = (async () => { calls++; return Response.json({ result: calls === 1 ? { isError: true, content: [{ type: "text", text: say }] } : { content: [{ type: "text", text: "saved" }] } }); }) as typeof fetch;
  try {
    assert.equal((await callTool({ url: "x", token: "t" }, "save_record", {})).text, "saved");
    assert.equal(calls, 2);
    calls = 0; say = "Error: Saved, but its history did not. Could not check your Penney login. Nothing was changed.";
    assert.equal((await callTool({ url: "x", token: "t" }, "save_record", {})).ok, false);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = real; }
});
test("email: each person reaches only the mail they may read", async () => {
  const as = (role: string, email: string) => ({ ...d, who: { id: U(9), role, email } });
  const scope = async (who: AppDeps) => { scopes = []; assert.ok((await runApp("search_emails", {}, who)).ok); return scopes.join(); };
  assert.equal(await scope(as("owner", "o@p.com")), "");
  assert.equal(await scope(as("office_admin", "l_r@p.com")), `created_by.eq.${U(9)},to_email.ilike.%l\\_r@p.com%,project_id.not.is.null`);
  assert.equal(await scope(as("project_manager", "rick@p.com")), `created_by.eq.${U(9)},to_email.ilike.%rick@p.com%`);
  T.projects[0].assigned_pm = U(9); T.projects[0].customer = { email: "ann@x.com" };
  assert.match(await scope(as("project_manager", "hclick@penneyconstructioninc.com")), new RegExp(`project_id\\.in\\.\\(${U(10)}\\).*from_email\\.ilike\\.ann@x\\.com`));
  hidden = true;
  const rick = as("project_manager", "rick@p.com");
  for (const a of [{ email_id: U(71) }, { gmail_message_id: "g" }, { message_id: "g" }]) assert.match((await mailBlocked(a, rick))!.error!, /someone else/);
  assert.equal(await mailBlocked({ email_id: U(71) }, as("owner", "o@p.com")), undefined);
  assert.equal(await mailBlocked({ project_id: U(10) }, rick), undefined);
  assert.equal((await runApp("sort_emails", { email_ids: [U(71)], mark: "clear" }, as("owner", "o@p.com"))).ok, false);
  assert.ok(!acts.some((a) => a[0] === "update"));
});
