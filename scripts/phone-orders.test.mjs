// What the bosses tell Max to do, done while they are still talking. Pretend database, phone and mail. node --test scripts/phone-orders.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { loadCalls } from "./phone-agent-load.mjs";
const require = createRequire(import.meta.url), ts = require("typescript"), talk = loadCalls();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// The two waits are cut short, everything else is the real file.
const src = (f, req) => { const m = { exports: {} }; new Function("module", "exports", "require", ts.transpileModule(readFileSync(new URL(`../src/lib/calls/${f}.ts`, import.meta.url), "utf8").replace("GATHER = 6_000, CHECK = 5_000", "GATHER = 20, CHECK = 10"), { compilerOptions: { module: 1, target: 9, esModuleInterop: true } }).outputText)(m, m.exports, req); return m.exports; };

const VIC = { key: "sub:v", code: "S1", name: "Vic Electric", label: "Vic Electric", role: "sub", phone: "+19785550101", email: "vic@x.com", profileId: null };
const OTTO = { key: "sub:o", code: "S2", name: "Otto", label: "Otto", role: "sub", phone: null, email: "otto@x.com", profileId: null };
const HOWIE = { key: "employee:h", code: "O1", name: "Howie Click", label: "Howie", role: "pm", phone: "+19785550199", email: "howie@x", profileId: "ph" };
function world(o = {}) {
  process.env.NODE_ENV = o.env ?? "production";
  const can = { name: "Howie", profileId: "ph", sure: o.sure ?? true, people: [VIC, OTTO].map((p) => ({ code: p.code, key: p.key, name: p.name, what: p.role, phone: !!p.phone, email: true })), jobs: [{ code: "J1", projectId: "p1", job: "Alder Street", pm: "Howie" }], rows: [] };
  const row = { id: "11111111-1111-4111-8111-111111111111", slot: "in-1", person_key: HOWIE.key, person_name: "Howie Click", status: "talking", outcome: null, can_do: can, orders: [], notes: [], updated_at: new Date().toISOString() };
  const rows = [row, ...(o.rows ?? [])], mails = [], rung = [];
  const from = (name) => {
    assert.equal(name, "schedule_calls");
    const f = []; let op, body, one = false;
    const run = () => {
      if (op === "insert") { if (rows.some((r) => r.slot === body.slot && r.person_key === body.person_key)) return { data: null, error: { message: "dup" } }; const r = { id: `call${rows.length}`, updated_at: new Date().toISOString(), outcome: null, notes: [], orders: [], ...body }; rows.push(r); return { data: r, error: null }; }
      if (op === "update" && o.noSave?.(body)) return { data: null, error: { message: "db down" } };
      const hit = rows.filter((r) => f.every((x) => x(r)));
      if (op === "update") hit.forEach((r) => Object.assign(r, structuredClone(body)));
      return { data: structuredClone(one ? hit[0] ?? null : hit), error: null };
    };
    const q = { select: () => q, insert: (b) => (op = "insert", body = b, q), update: (b) => (op = "update", body = b, q), eq: (k, v) => (f.push((r) => r[k] === v), q), in: (k, v) => (f.push((r) => v.includes(r[k])), q), gte: (k, v) => (f.push((r) => r[k] >= v), q), limit: () => q, single: () => (one = true, q), maybeSingle: () => (one = true, q), then: (a, b) => Promise.resolve().then(run).then(a, b) };
    return q;
  };
  const people = [VIC, OTTO, HOWIE], canFile = src("can", (n) => ({ "server-only": {}, "@/lib/auth/role-access": { JORGE_EMAILS: [] }, "@/lib/subs/sub-digest": {}, "./talk": talk }[n]));
  const mods = {
    "./push": {},
    "server-only": {}, "@/lib/board/crew-board-data": {}, "@/lib/board/crew-colors": {}, "@/lib/schedule/revalidate": {},
    "@/lib/sub-portal/et-day": { todayET: () => "2027-01-04", addDays: (d, n) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10), etParts: () => ({ hour: o.hour ?? 10 }), etTimeLabel: () => "10:00 AM" },
    "@/lib/tomorrow/plan": {}, "@/lib/tomorrow/propose": { planContext: async () => ({ jobs: [{ ref: "J1", p: { id: "p1" } }] }) }, "@/lib/tomorrow/run": { workDateAfter: (d) => new Date(Date.parse(d) + 86_400_000).toISOString().slice(0, 10) },
    "./back-words": src("back-words"), "./can": { ...canFile, isBoss: () => false }, "./log": { recentCalls: async () => structuredClone(rows) }, "./texts": {}, "./look": { callVoice: async () => "v", canEmail: (p) => !!p.email, reachable: async () => people, officePeople: async () => [] }, "./main-words": { listenFor: (a) => a },
    "./send-as": { sendAs: async (_a, profile, phone, to, items) => { if (o.mail) throw new Error(o.mail); mails.push({ profile, phone, to: to.email, items }); } },
    "./talk": talk, "./twilio": { placeCall: async (to, id) => { if (o.phone) throw new Error(o.phone); rung.push({ to, id }); return "CA1"; } },
  };
  const x = src("orders", (n) => { if (!(n in mods)) throw new Error(`unexpected ${n}`); return mods[n]; }), admin = { from };
  const t = x.takeOrders(admin, structuredClone(row));
  // An email takes two: he reads it out, they say yes.
  t.mail = async (m) => { const a = await t.act(m, 1); return a.startsWith("NOT SENT YET") ? t.act({ ...m, text: "" }, 2) : a; };
  return { t, run: () => x.runOrders(admin), row, rows, mails, rung };
}
const say = (kind, who, text) => ({ kind, who: [who], job: "J1", line: "", day: "", text });

test("an email goes out during the call, from the mailbox of whoever asked", async () => {
  const w = world(); assert.match(await w.t.mail(say("email", "S1", "Can you start Monday at 7?")), /Howie's own email/); await wait(10);
  assert.deepEqual(w.mails, [{ profile: "ph", phone: HOWIE.phone, to: "vic@x.com", items: [{ job: "Alder Street", text: "Can you start Monday at 7?" }] }]);
  assert.deepEqual(w.t.news, ["The email to Vic went out."]); assert.equal(w.row.orders[0].result, "Emailed");
  await w.t.finish(); w.row.status = "done"; await w.run(); assert.equal(w.mails.length, 1);
});
test("no email leaves before they heard it and answered", async () => {
  const w = world(), m = say("email", "S1", "Start Monday at 7?");
  assert.match(await w.t.act(m, 3), /NOT SENT YET.*Start Monday at 7/); assert.match(await w.t.act(m, 3), /NOT SENT YET/); assert.match(await w.t.act({ ...m, text: "" }, 3), /NOT SENT YET/);
  assert.match(await w.t.act({ ...m, text: "Start Tuesday at 7?" }, 4), /NOT SENT YET.*Tuesday/); await wait(10); assert.equal(w.mails.length, 0);
  assert.match(await w.t.act({ ...m, text: "" }, 5), /Sending it now/); await wait(10); assert.equal(w.mails.length, 1); assert.equal(w.mails[0].items[0].text, "Start Tuesday at 7?");
});
test("an email that fails is told and never called sent", async () => {
  const w = world({ mail: "their Gmail is not connected" }); await w.t.mail(say("email", "S1", "Hi")); await wait(10);
  assert.match(w.t.news.join(), /did NOT go out.*not connected/); assert.equal(w.row.orders[0].status, "failed");
});
test("two questions for one person are one call, and what came of it comes back", async () => {
  const w = world(); assert.match(await w.t.act(say("call", "S1", "Is he good Monday?")), /another line/); await w.t.act(say("call", "S1", "How many guys?")); await wait(45);
  assert.equal(w.rung.length, 1); const c = w.rows[1]; assert.equal(c.items.length, 2); assert.match(c.slot, /^ask-11111111-/);
  Object.assign(c, { status: "done", outcome: "settled" }); await wait(30); assert.match(w.t.news.join(), /finished calling Vic Electric: settled/);
  // Later in the same call he can be rung again.
  await w.t.act(say("call", "S1", "One more thing")); await wait(45); assert.equal(w.rung.length, 2);
});
test("hanging up before the call went out leaves it for right after, one time", async () => {
  const w = world(); await w.t.act(say("call", "S1", "Good Monday?")); await w.t.finish(); assert.equal(w.rung.length, 0);
  w.row.status = "done"; assert.equal((await w.run()).called, 1); assert.equal((await w.run()).called, 0); assert.equal(w.rung.length, 1);
});
test("somebody already on the phone with us is rung after", async () => {
  const w = world({ rows: [{ id: "z", slot: "x", person_key: "sub:v", status: "talking", updated_at: new Date().toISOString() }] });
  await w.t.act(say("call", "S1", "Good Monday?")); await wait(45); assert.equal(w.rung.length, 0); assert.equal(w.row.orders[0].status, "asked");
});
test("nothing goes out for a caller we can't vouch for, off the live app, or if it can't be written down", async () => {
  const a = world({ sure: false }); assert.match(await a.t.mail(say("email", "S1", "Hi")), /^Held/);
  const b = world({ env: "development" }); await b.t.mail(say("email", "S1", "Hi"));
  const c = world({ noSave: (x) => x.orders?.some((o) => o.result === "Going out") }); await c.t.mail(say("email", "S1", "Hi"));
  const d = world({ noSave: () => true }); assert.match(await d.t.mail(say("email", "S1", "Hi")), /^NOT DONE/);
  await wait(15); for (const w of [a, b, c, d]) assert.equal(w.mails.length, 0);
});
test("no number means he offers an email, not a question sent as an email", async () => { const w = world(); assert.match(await w.t.act(say("call", "S2", "Ask him")), /NOT DONE.*email/); await wait(30); assert.equal(w.mails.length + w.rung.length, 0); });
test("nobody is rung at night", async () => { const w = world({ hour: 21 }); assert.match(await w.t.act(say("call", "S1", "x")), /too late/); });

const mail = async (me, token = "tok") => {
  const sent = []; const x = src("send-as", (n) => ({ "server-only": {}, "@/lib/google/gmail": { sendLargeEmailWithAccessToken: async (m, t) => sent.push({ ...m, t }) }, "@/lib/google/server-auth": { getAccessTokenFromRefreshToken: async () => token }, "./send-as-words": src("send-as-words", () => ({})) }[n]));
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: me, error: null }) };
  const err = await x.sendAs({ from: () => q }, "ph", "+19788155319", { name: "Vic Electric", email: "vic@x.com" }, [{ job: "Alder Street", text: "Start <Monday> at 7" }]).then(() => "", (e) => e.message); return { sent, err };
};
test("the email is signed by them, with their title and number", async () => {
  const { sent: [m] } = await mail({ full_name: "Howie Clickstein", email: "hclick@penneyconstructioninc.com", google_refresh_token: "r" });
  assert.equal(m.subject, "Alder Street"); assert.match(m.body, /^Hi Vic,\n\nStart &lt;Monday&gt; at 7\n\nThanks,\nHowie$/);
  for (const s of ["Howie Clickstein", "Project Manager", "978-815-5319", "hclick@penneyconstructioninc.com"]) assert.ok(m.signature.includes(s), s);
  assert.doesNotMatch(m.body + m.signature, /scheduler|\bAI\b/);
});
test("a mailbox that is not connected sends nothing, never somebody else's", async () => {
  for (const r of [await mail({ full_name: "Howie", email: "h@x", google_refresh_token: null }), await mail({ full_name: "Howie", email: "h@x", google_refresh_token: "r" }, null)]) { assert.equal(r.sent.length, 0); assert.match(r.err, /not connected/); }
});
test("no second hello or goodbye, and the message itself is left alone", () => {
  const { bare } = src("send-as-words", () => ({}));
  assert.equal(bare("Hi Hank, Dan is off Birch Monday."), "Dan is off Birch Monday.");
  assert.equal(bare("The walls are ready Tuesday. Let me know. Thanks, Milton"), "The walls are ready Tuesday. Let me know.");
  for (const s of ["The walls are ready Tuesday.", "High ceilings are done, start Monday.", "Dan did his best work at Alder."]) assert.equal(bare(s), s);
});
