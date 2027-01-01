// Max emails subs for prices and answers with the project manager on copy, keeps after it, and awards on one yes. Pretend database and mail. node --test scripts/phone-submail.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const ts = createRequire(import.meta.url)("typescript");
const load = (f, req = () => ({})) => { const m = { exports: {} }; new Function("module", "exports", "require", ts.transpileModule(readFileSync(new URL(`../src/lib/${f}.ts`, import.meta.url), "utf8"), { compilerOptions: { module: 1, target: 9, esModuleInterop: true } }).outputText)(m, m.exports, req); return m.exports; };
const words = load("calls/sub-mail-words"), pushWords = load("calls/push-words"), DAY = "2027-01-04", OLD = "2026-12-30T15:00:00.000Z", RYAN = "rpenney@penneyconstructioninc.com";
const add = (d, n) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10), norm = (s) => (s ?? "").toLowerCase();
const A = (id, o = {}) => ({ id, project_id: "job1", kind: "get_quote", trade: "plumbing", words: "Can you price the bathroom plumbing at 7 Hamilton St? One tub, one toilet.", file_ids: [], quote_id: null, thread_id: null, tries: 0, sent_at: null, first_sent_at: null, status: "open", next_on: DAY, subcontractor_id: "sub1", created_at: id, goal: "g", ask: "a", why: "w", projects: { name: "Rand", status: "in_progress", assigned_pm: "howie" }, subcontractors: { company_name: "Cosentino", contact_name: "John C", email: "John@c.com", is_active: true }, ...o });
const asked = (o = {}) => A("1", { first_sent_at: OLD, sent_at: OLD, tries: 1, thread_id: "t1", ...o });
function world(o = {}) {
  process.env.NODE_ENV = o.env ?? "production";
  const mail = [], tables = {
    max_pushes: o.asks ?? [A("1")], app_settings: o.set === null ? [] : [{ key: "max_sub_emails", value: o.set ?? "on" }], quote_requests: o.quotes ?? [], inbox_emails: o.inbox ?? [], project_files: o.files ?? [], project_file_overrides: o.old ?? [], project_subcontractors: o.links ?? [], change_orders: [],
    subcontractors: [{ id: "sub1", contact_name: "John C", company_name: "Cosentino", email: "john@c.com" }],
    profiles: [{ id: "jorge", email: "jorge@x", full_name: "Jorge B", google_refresh_token: "r" }, { id: "howie", email: "howie@x", full_name: "Howie C", role: "project_manager" }, { id: "ryan", email: RYAN, full_name: "Ryan P" }, { id: "milton", email: "milton@x", full_name: "Milton A", role: "project_manager" }],
  };
  const from = (name) => {
    const f = []; let op, body, one = false;
    const run = () => {
      if (op === "insert") { const r = { id: `new${tables[name].length}`, ...body }; tables[name].push(r); return { data: r, error: null }; }
      if (op === "upsert") { tables[name].push(body); return { data: null, error: null }; }
      const hit = tables[name].filter((r) => f.every((x) => x(r))); if (op === "update") hit.forEach((r) => Object.assign(r, body)); if (op === "delete") tables[name] = tables[name].filter((r) => !hit.includes(r));
      return { data: structuredClone(one ? hit[0] ?? null : hit), error: null };
    };
    const w = (t) => (f.push(t), q), q = { select: () => q, order: () => q, limit: () => q, insert: (b) => (op = "insert", body = b, q), upsert: (b) => (op = "upsert", body = b, q), update: (b) => (op = "update", body = b, q), delete: () => (op = "delete", q), eq: (k, v) => w((r) => r[k] === v), neq: (k, v) => w((r) => r[k] !== v), is: (k, v) => w((r) => (r[k] ?? null) === v), not: (k) => w((r) => r[k] != null), in: (k, v) => w((r) => v.includes(r[k])), lte: (k, v) => w((r) => r[k] <= v), gt: (k, v) => w((r) => r[k] > v), gte: (k, v) => w((r) => r[k] && r[k] >= v), ilike: (k, v) => w((r) => r[k].toLowerCase() === v.toLowerCase()), or: (s) => w((r) => s.split(",").some((x) => { const [k, , v] = x.split("."); return r[k] === v; })), maybeSingle: () => (one = true, q), single: () => (one = true, q), then: (a, b) => Promise.resolve().then(run).then(a, b) };
    return q;
  };
  const admin = { from, storage: { from: () => ({ download: async (p) => ({ data: p === "gone" ? null : new Blob(["x".repeat(o.big ? 16 * 1024 * 1024 : 3)]) }) }) } };
  const day = { todayET: (d) => (d ? d.toISOString().slice(0, 10) : DAY), addDays: add, etParts: () => ({ hour: o.hour ?? 9 }) }, run = { workDateAfter: (d) => add(d, o.holiday ? 2 : 1) };
  // Today in this pretend world is a fixed day, so "sent today" is too.
  const now = Date; globalThis.Date = class extends now { constructor(...a) { super(...(a.length ? a : [`${DAY}T14:05:00.000Z`])); } static now() { return now.parse(`${DAY}T14:05:00.000Z`); } };
  const sendAs = async (_a, me, _p, to, items, cc, more = {}) => { if (o.broken) throw new Error("Gmail refused"); mail.push({ me, to: to.email, text: items[0].text, cc, subject: more.subject, files: (more.files ?? []).map((f) => f.filename), thread: more.threadId }); return { id: "m1", threadId: "t1" }; };
  const mods = { "@/lib/auth/role-access": { JORGE_EMAILS: ["jorge@x"] }, "@/lib/notifications/test-mode": { isNotificationTestMode: async () => !!o.testMode }, "@/lib/sub-portal/et-day": day, "@/lib/tomorrow/run": run, "@/lib/subs/sub-digest": { shortJobName: (x) => x }, "@/lib/trade-key": { normalizeTradeKey: norm }, "./look": { callMode: async () => o.mode ?? "jorge" }, "./send-as": { sendAs }, "./sub-mail-words": words, "./push-words": pushWords, "./talk": { plainWords: norm }, "@/lib/change-orders/service": {}, "@/lib/subs/agreements": { subContractLockMessage: async () => o.locked ?? null }, "@/lib/sub-portal/statuses": { subContractLockedMessage: () => null } };
  mods["@/lib/subs/award"] = load("subs/award", (n) => mods[n] ?? {});
  const get = (n) => mods[n] ?? {}, x = load("calls/sub-mail", get), push = load("calls/push", get);
  return { mail, t: tables, go: () => x.sendSubMail(admin), take: (who) => push.takePushes(admin, { id: "call", slot: `push-${DAY}-1`, can_do: { name: who, profileId: who, sure: true } }), back: () => { globalThis.Date = now; } };
}
const on = (name, fn) => test(name, async () => { const real = Date; try { await fn(); } finally { globalThis.Date = real; } });

on("the sub gets it from Jorge, with that job's project manager and Ryan on copy, one time, and the job shows we asked", async () => {
  const w = world(); await Promise.all([w.go(), w.go()]); await w.go();
  assert.equal(w.mail.length, 1); const m = w.mail[0]; assert.deepEqual([m.me, m.to, m.cc], ["jorge", "john@c.com", `howie@x, ${RYAN}`]); assert.match(m.text, /Howie is running this job.*reply all/s); assert.equal(m.subject, "Plumbing price for Rand");
  const q = w.t.quote_requests; assert.equal(q.length, 1); assert.equal(q[0].status, "awaiting_reply"); assert.equal(w.t.max_pushes[0].quote_id, q[0].id); assert.equal(w.t.max_pushes[0].next_on, "2027-01-06"); assert.equal(w.t.max_pushes[0].status, "open");
});
on("a job that is Jorge's, Ryan's or nobody's has the right people on copy", async () => {
  for (const [pm, cc] of [["jorge", RYAN], [null, RYAN], ["ryan", RYAN], ["milton", `milton@x, ${RYAN}`]]) { const w = world({ asks: [A("1", { projects: { name: "Rand", status: "contracted", assigned_pm: pm } })] }); await w.go(); assert.equal(w.mail[0].cc, cc); w.back(); }
});
on("nothing goes on a day off, outside work hours, switched off, in test mode or outside the live app", async () => {
  for (const o of [{ holiday: true }, { hour: 7 }, { hour: 17 }, { set: null }, { set: "off" }, { mode: "off" }, { testMode: true }, { env: "test" }]) { const w = world(o); await w.go(); assert.equal(w.mail.length, 0, JSON.stringify(o)); w.back(); }
});
on("it stays home when the job closed, the trade is awarded, the price is in, or there is no good address", async () => {
  const sub = (s) => ({ asks: [A("1", { subcontractors: { company_name: "C", contact_name: "", email: "a@b.co", is_active: true, ...s } })] }), Q = (o) => ({ quotes: [{ id: "q", project_id: "job1", subcontractor_id: "sub1", trade: "Plumbing", amount: 900, status: "received", ...o }] });
  for (const [o, s] of [[{ asks: [A("1", { projects: { name: "R", status: "completed" } })] }, "dropped"], [Q({}), "done"], [Q({ status: "accepted", subcontractor_id: "other" }), "done"], [sub({ email: null }), "stuck"], [sub({ email: "a@b.co, c@d.co" }), "stuck"], [sub({ is_active: false }), "stuck"]]) { const w = world(o); await w.go(); assert.equal(w.mail.length, 0); assert.equal(w.t.max_pushes[0].status, s, JSON.stringify(o)); w.back(); }
  const w = world(Q({ trade: "electrical" })); await w.go(); assert.equal(w.mail.length, 1);
});
on("he never writes money, our budget, another sub's price or a yes", async () => {
  for (const bad of ["We carried $7,200 for this plumbing work.", "Your price is over our budget for the bath.", "Another plumber came in lower on this.", "You have got the job, go ahead and order.", "We accept your quote for the bathroom work.", "Can you do the whole bathroom for 7k total?"]) { const w = world({ asks: [A("1", { words: bad })] }); await w.go(); assert.equal(w.mail.length, 0, bad); assert.equal(w.t.max_pushes[0].status, "dropped"); w.back(); }
  for (const a of [{ kind: "get_quote" }, { kind: "ask_sub" }]) for (const n of [1, 2]) assert.ok(words.safeWords(words.chaseMail({ ...a, job: "Rand", trade: "plumbing", words: "" }, n)));
});
on("he keeps after it in the same thread, backs off when they write, stops when the price lands, and gives up out loud", async () => {
  let w = world({ asks: [asked()] }); await w.go(); assert.equal(w.mail[0].thread, "t1"); assert.match(w.mail[0].subject, /^Re: /); assert.match(w.mail[0].text, /checking on your price/); assert.equal(w.t.quote_requests.length, 0); w.back();
  w = world({ asks: [asked()], inbox: [{ from_email: "john@c.com", date: "2027-01-03T20:00:00Z", snippet: "Friday", project_id: "job1" }] }); await w.go(); assert.equal(w.mail.length, 0); assert.equal(w.t.max_pushes[0].next_on, "2027-01-05"); assert.match(w.t.max_pushes[0].answer, /Friday/); w.back();
  w = world({ asks: [asked({ tries: 3 })] }); await w.go(); assert.equal(w.mail.length, 0); assert.equal(w.t.max_pushes[0].status, "stuck"); w.back();
  w = world({ asks: [asked({ quote_id: "mine" })], quotes: [{ id: "mine", project_id: "job1", subcontractor_id: "sub1", trade: "plumbing", amount: null, status: "awaiting_reply" }, { id: "real", project_id: "job1", subcontractor_id: "sub1", trade: "plumbing", amount: 900, status: "received" }] }); await w.go(); assert.equal(w.t.max_pushes[0].status, "done"); assert.deepEqual(w.t.quote_requests.map((q) => q.id), ["real"]); w.back();
  w = world({ asks: [asked({ kind: "ask_sub" })], inbox: [{ from_email: "JOHN@c.com", date: "2027-01-02T20:00:00Z", snippet: "Yes, permit is in", thread_id: "t1" }] }); await w.go(); assert.equal(w.t.max_pushes[0].status, "done"); w.back();
  w = world({ asks: [asked()], inbox: [{ from_email: "john@c.com", date: "2027-01-03T20:00:00Z", snippet: "other job", project_id: "job9" }] }); await w.go(); assert.equal(w.mail.length, 1);
});
on("only this job's latest drawings go, and never one with our money in it", async () => {
  const F = (o) => ({ id: "f1", project_id: "job1", category: "construction_drawings", filename: "A1.pdf", size: 3, storage_path: "p", storage_bucket: "project-files", ...o }), ask = [A("1", { file_ids: ["f1", "f2"] })];
  let w = world({ asks: ask, files: [F(), F({ id: "f2", filename: "Estimate.pdf" })] }); await w.go(); assert.deepEqual(w.mail[0].files, ["A1.pdf"]); w.back();
  for (const o of [{ files: [F({ project_id: "job2" })] }, { files: [F()], old: [{ project_id: "job1", file_key: "a1.pdf|3", superseded_at: "x" }] }, { files: [F()], big: true }, { files: [F({ storage_path: "gone" })] }]) { w = world({ asks: [A("1", { file_ids: ["f1"] })], ...o }); await w.go(); assert.equal(w.mail.length, 0, JSON.stringify(o)); w.back(); }
});
on("two to one sub and ten in all is the most in a day, and a broken send is never tried again by itself", async () => {
  const many = (same) => Array.from({ length: 14 }, (_, i) => A(String(i).padStart(2, "0"), { trade: `t${i}`, subcontractor_id: same ? "sub1" : `s${i}` }));
  let w = world({ asks: many(true) }); await w.go(); await w.go(); assert.equal(w.mail.length, 2); w.back(); w = world({ asks: many(false) }); await w.go(); await w.go(); assert.equal(w.mail.length, 10); w.back();
  w = world({ broken: true }); await w.go(); await w.go(); assert.equal(w.t.max_pushes[0].status, "stuck"); assert.equal(w.t.quote_requests.length, 0);
});

const AW = { kind: "award", quote_id: "q1", status: "open", words: null }, Q1 = { id: "q1", project_id: "job1", subcontractor_id: "sub1", subcontractor_name: "Cosentino", trade: "plumbing", amount: 9700, status: "received" }, yes = { code: "P1", answer: "award", day: "", said: "" };
on("the project manager's one yes awards it, and the sub hears it from them", async () => {
  const w = world({ asks: [A("1", AW)], quotes: [{ ...Q1 }, { ...Q1, id: "q2", subcontractor_id: "s2" }] }), t = await w.take("howie"); assert.match(t.brief, /Cosentino, plumbing, \$9,700/);
  assert.match(await t.run(yes, 1), /NOT AWARDED/); assert.equal(w.t.quote_requests[0].status, "received");
  assert.match(await t.run(yes, 2), /^AWARDED/); assert.equal(w.t.quote_requests[0].status, "accepted"); assert.equal(w.t.quote_requests[1].status, "received"); assert.equal(w.t.project_subcontractors[0].contract_amount, 9700);
  assert.deepEqual([w.mail[0].me, w.mail[0].to, w.mail[0].cc], ["howie", "john@c.com", RYAN]); await t.run(yes, 3); assert.equal(w.mail.length, 1);
});
on("nobody else can award it, and it is refused when the sub already has a price or a signed work order", async () => {
  let w = world({ asks: [A("1", AW)], quotes: [{ ...Q1 }] }); assert.equal(await w.take("milton"), undefined); w.back();
  w = world({ asks: [A("1", AW)], quotes: [{ ...Q1 }], links: [{ project_id: "job1", subcontractor_id: "sub1", contract_amount: 5000 }] }); assert.match(await (await w.take("howie")).run(yes, 2), /already has a price/); assert.equal(w.t.quote_requests[0].status, "received"); w.back();
  w = world({ asks: [A("1", AW)], quotes: [{ ...Q1 }], locked: "Locked by WO-1" }); assert.match(await (await w.take("howie")).run(yes, 2), /NOT AWARDED: Locked/); assert.equal(w.mail.length, 0); w.back();
  w = world({ asks: [A("1", AW)], quotes: [{ ...Q1, status: "accepted" }] }); assert.equal(await w.take("howie"), undefined); assert.equal(w.t.max_pushes[0].status, "done"); w.back();
  w = world({ asks: [A("1", AW)], quotes: [{ ...Q1 }], broken: true }); assert.match(await (await w.take("howie")).run(yes, 2), /did NOT go/); assert.equal(w.t.quote_requests[0].status, "accepted");
});
on("what he emails by himself is never read to the project manager as a question", async () => { const w = world({ asks: [A("1"), A("2", { kind: "ask_sub" })] }); assert.equal(await w.take("howie"), undefined); });

test("the daily check has to cover every job and can only do what the records back up", async () => {
  const j = await import("../../max-computer/jobs.mjs").catch(() => null); if (!j) return;
  const id = (n) => `${n}1111111-1111-4111-8111-111111111111`, J = (n, s = {}) => ({ project_id: id(n), job: `Job ${n} \u2014 1 Main St`, sheet: { status: "in_progress", quotes: [{ id: id(7), sub_id: id(5), amount: 900, status: "received" }], drawings: [{ id: id(6), name: "A1" }], ...s } }), subs = [{ id: id(5), name: "C" }];
  const d = (o) => ({ kind: "get_quote", project_id: id(1), sub_id: id(5), trade: "plumbing", goal: "g", ask: "a", words: "Can you price the bath plumbing at 1 Main St?", why: "w", ...o }), read = (list, jobs = [J(1), J(2)], open = []) => j.readJobs(JSON.stringify({ jobs: [{ id: id(1), missing: ["plumber"] }], do: list, done: [] }), jobs, subs, open);
  const r = read([d()]); assert.deepEqual(r.jobs, [{ id: id(1), job: "Job 1", missing: ["plumber"] }]); assert.deepEqual(r.skipped.map((x) => x.project_id), [id(2)]); assert.equal(r.acts.length, 1);
  for (const bad of [{ sub_id: id(9) }, { project_id: id(9) }, { words: "We carried $900 for this bath plumbing" }, { words: "Price this from the attached drawings please" }, { trade: "" }, { kind: "pay" }, { kind: "award", quote_id: id(8) }]) assert.equal(read([d(bad)]).acts.length, 0, JSON.stringify(bad));
  assert.equal(read([d({ words: "Price this from the attached drawings please", file_ids: [id(6), id(9)] })]).acts[0].file_ids.length, 1); assert.equal(read([d(), d()]).acts.length, 1); assert.equal(read([d()], undefined, [{ kind: "get_quote", project_id: id(1), subcontractor_id: id(5), trade: "plumbing", status: "no" }]).acts.length, 0);
  assert.equal(read([d({ kind: "award", quote_id: id(7) })]).acts.length, 1); assert.equal(read([d({ kind: "award", quote_id: id(7) })], [J(1, { status: "proposal_sent" })]).acts.length, 0);
  assert.equal(j.pick(Array.from({ length: 20 }, () => ({ kind: "get_quote" }))).length, 8); assert.equal(j.batches(Array.from({ length: 9 }, (_, n) => ({ sheet: "x".repeat(30_000), n }))).flat().length, 9);
  assert.equal(String(j.NEVER), readFileSync(new URL("../src/lib/calls/sub-mail-words.ts", import.meta.url), "utf8").match(/NEVER = (\/.*\/i);/)[1]);
});
