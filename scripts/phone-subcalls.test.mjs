// Max phones a sub who did not answer his email, and the project manager hears what the sub said. Pretend database and phone. node --test scripts/phone-subcalls.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const ts = createRequire(import.meta.url)("typescript");
const load = (f, req = () => ({})) => { const m = { exports: {} }; new Function("module", "exports", "require", ts.transpileModule(readFileSync(new URL(`../src/lib/calls/${f}.ts`, import.meta.url), "utf8"), { compilerOptions: { module: 1, target: 9, esModuleInterop: true } }).outputText)(m, m.exports, req); return m.exports; };
const talk = load("talk"), words = load("sub-call-words"), DAY = "2027-01-05", MON = "2027-01-04T13:05:00.000Z", add = (d, n) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10), norm = (s) => (s ?? "").toLowerCase();
const A = (id, o = {}) => ({ id, project_id: "job1", kind: "ask_sub", trade: "plumbing", words: "Does Wednesday 1/13 work for the rough at 34 Monument St?", quote_id: null, thread_id: "t1", sent_at: MON, first_sent_at: MON, next_on: "2027-01-06", status: "open", subcontractor_id: "s1", created_at: id, projects: { name: "Breen", status: "in_progress" }, subcontractors: { company_name: "Cosentino", contact_name: "John C", email: "john@c.com", phone: "978-430-0049", is_active: true }, ...o });
const C = (o = {}) => ({ id: "c0", created_at: `${DAY}T12:00:00.000Z`, updated_at: `${DAY}T12:00:00.000Z`, slot: `sub-${DAY}-1`, person_key: "sub:s1", person_name: "John C", status: "done", outcome: "settled", items: [{ push: "1" }], notes: [], ...o });
function world(o = {}) {
  process.env.NODE_ENV = o.env ?? "production";
  const rang = [], t = { max_pushes: o.asks ?? [A("1")], app_settings: o.set === null ? [] : [{ key: "max_sub_calls", value: o.set ?? "on" }], quote_requests: o.quotes ?? [], inbox_emails: o.inbox ?? [], schedule_calls: o.calls ?? [] };
  const from = (name) => {
    const f = []; let op, body, one = false;
    const run = () => {
      if (op === "insert") { if (o.noInsert === name) return { data: null, error: { message: "no" } }; if (name === "schedule_calls" && t[name].some((r) => r.slot === body.slot && r.person_key === body.person_key)) return { data: null, error: { code: "23505" } }; const r = { id: `new${t[name].length}`, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), outcome: null, notes: [], ...body }; t[name].push(r); return { data: r, error: null }; }
      const hit = t[name].filter((r) => f.every((x) => x(r))); if (op === "update") hit.forEach((r) => Object.assign(r, body));
      return { data: structuredClone(one ? hit[0] ?? null : hit), error: null };
    };
    const w = (x) => (f.push(x), q), q = { select: () => q, order: () => q, limit: () => q, insert: (b) => (op = "insert", body = b, q), update: (b) => (op = "update", body = b, q), eq: (k, v) => w((r) => r[k] === v), is: (k, v) => w((r) => (r[k] ?? null) === v), not: (k) => w((r) => r[k] != null), in: (k, v) => w((r) => v.includes(r[k])), like: (k, v) => w((r) => r[k].startsWith(v.slice(0, -1))), gt: (k, v) => w((r) => Date.parse(r[k]) > Date.parse(v)), gte: (k, v) => w((r) => r[k] >= v), ilike: (k, v) => w((r) => r[k].toLowerCase() === v.toLowerCase()), maybeSingle: () => (one = true, q), single: () => (one = true, q), then: (a, b) => Promise.resolve().then(run).then(a, b) };
    return q;
  };
  const now = Date, clock = `${DAY}T${o.at ?? "13:05"}:00.000Z`; globalThis.Date = class extends now { constructor(...a) { super(...(a.length ? a : [clock])); } static now() { return now.parse(clock); } };
  const day = { todayET: (d) => (d ? d.toISOString().slice(0, 10) : DAY), addDays: add, etParts: () => ({ hour: o.hour ?? 9 }), etTimeLabel: () => "9:05 AM" }, run = { workDateAfter: (d) => add(d, o.holiday ? 2 : 1) };
  const usPhone = (p) => (p ? `+1${p.replace(/\D/g, "")}` : null), missed = (r) => r.status === "no_answer" || r.status === "failed" || ["voicemail", "silent", "busy"].includes(r.outcome ?? "");
  const mods = { "@/lib/notifications/test-mode": { isNotificationTestMode: async () => !!o.testMode }, "@/lib/sub-portal/et-day": day, "@/lib/tomorrow/run": run, "@/lib/subs/sub-digest": { shortJobName: (x) => x }, "@/lib/trade-key": { normalizeTradeKey: norm }, "@/lib/auth/role-access": { JORGE_EMAILS: [] }, "./log": { recentCalls: async () => structuredClone(t.schedule_calls.filter((c) => c.created_at.slice(0, 10) === DAY)) }, "./look": { callMode: async () => o.mode ?? "jorge", callVoice: async () => "v", closeOldCalls: async () => {}, missed }, "./sub-call-words": words, "./talk": talk, "./twilio": { usPhone, phoneMissing: () => [], placeCall: async (to) => { if (o.broken) throw new Error("Twilio said no"); rang.push(to); return "CA1"; } }, "./sub-mail-words": {}, "./send-as": {} };
  mods["./sub-mail"] = load("sub-mail", (n) => mods[n] ?? {});
  const x = load("sub-calls", (n) => mods[n] ?? {}), admin = { from };
  return { rang, t, go: () => x.callSubs(admin), take: (row) => x.takeAsks(admin, row), asked: (p) => x.askedSub(admin, p), back: () => { globalThis.Date = now; } };
}
const on = (name, fn) => test(name, async () => { const real = Date; try { await fn(); } finally { globalThis.Date = real; } });
const none = async (o, n = 0) => { const w = world(o); await w.go(); assert.equal(w.rang.length, n, JSON.stringify(o)); w.back(); };

on("no answer to the email by the next work day is one call, about everything he owes us", async () => {
  const w = world({ asks: [A("1"), A("2", { project_id: "job2", projects: { name: "Rand", status: "contracted" } })] }); await Promise.all([w.go(), w.go()]); await w.go();
  assert.deepEqual(w.rang, ["+19784300049"]); assert.deepEqual(w.t.schedule_calls[0].items.map((i) => [i.job, i.push]), [["Breen", "1"], ["Rand", "2"]]); assert.match(w.t.schedule_calls[0].brief, /You called John C, subcontractor/);
});
on("no call the same day as the email, on a day off, after hours, switched off, in test mode or outside the live app", async () => {
  for (const o of [{ asks: [A("1", { sent_at: `${DAY}T12:00:00.000Z` })] }, { asks: [A("1", { sent_at: null })] }, { holiday: true }, { hour: 7 }, { hour: 16 }, { set: null }, { set: "off" }, { mode: "off" }, { testMode: true }, { env: "test" }]) await none(o);
});
on("no call when he wrote back, somebody is on that email, the price is in, the job closed, or there is no number", async () => {
  const m = (o) => ({ inbox: [{ id: "m", from_email: "JOHN@c.com", date: "2027-01-04T20:00:00Z", project_id: null, thread_id: "x", ...o }] }), q = { asks: [A("1", { kind: "get_quote" })] }, Q = (o) => [{ id: "q", project_id: "job1", subcontractor_id: "s1", trade: "Plumbing", amount: 900, status: "received", ...o }];
  for (const o of [m({}), m({ project_id: "job1" }), m({ from_email: "howie@penney", thread_id: "t1", project_id: "job1" }), { ...q, quotes: Q({}) }, { ...q, quotes: Q({ subcontractor_id: "z", status: "accepted" }) }, { asks: [A("1", { projects: { name: "B", status: "completed" } })] }, { asks: [A("1", { subcontractors: { ...A("1").subcontractors, phone: null } })] }, { asks: [A("1", { subcontractors: { ...A("1").subcontractors, is_active: false } })] }]) await none(o);
  await none(m({ project_id: "job9" }), 1); await none(m({ date: "2027-01-04T10:00:00Z", project_id: "job1" }), 1); await none({ ...q, quotes: Q({ amount: null, status: "awaiting_reply" }) }, 1);
});
on("one talk a day, one more try if he missed it, one call day for each email, and never after he said stop", async () => {
  await none({ calls: [C()] }); await none({ calls: [C({ slot: "ask-1" })] }); await none({ calls: [C({ slot: "in-1" })] }); await none({ calls: [C({ status: "talking" })] });
  await none({ calls: [C({ outcome: "voicemail" })] }); await none({ at: "16:05", calls: [C({ outcome: "voicemail" })] }, 1); await none({ at: "19:05", calls: [C({ outcome: "voicemail" }), C({ slot: `sub-${DAY}-2`, status: "no_answer", created_at: `${DAY}T15:00:00.000Z` })] });
  const old = (o) => C({ slot: "sub-2027-01-04-1", created_at: "2027-01-04T15:00:00.000Z", ...o }); await none({ calls: [old({ outcome: "voicemail" })] }); await none({ calls: [old({ items: [{ push: "9" }] })] }, 1); await none({ calls: [old({ created_at: "2027-01-03T15:00:00.000Z" })] }, 1);
  await none({ calls: [C({ slot: "x", created_at: "2026-11-01T15:00:00.000Z", outcome: "stop" })] });
  await none({ asks: Array.from({ length: 12 }, (_, i) => A(`${i}`, { subcontractor_id: `s${i}`, thread_id: `t${i}` })) }, 8);
  const w = world({ broken: true }); await w.go(); assert.equal(w.t.schedule_calls[0].status, "failed");
});
const out = (items, o = {}) => ({ id: "call", slot: `sub-${DAY}-1`, person_key: "sub:s1", person_name: "John C", can_do: null, items, ...o }), say = (o) => ({ code: "A1", answer: "got", price: 0, day: "", said: "The 13th works, three days.", ...o });
on("what he said closes it and goes to the project manager, and a price on the phone is never one we can award", async () => {
  let w = world(), c = await w.take(out([{ push: "1" }])); assert.match(c.brief, /A1 Breen/); assert.match(await c.run(say()), /Written down/); assert.match(await c.run(say()), /already/);
  assert.equal(w.t.max_pushes[0].status, "done"); assert.equal(w.t.max_pushes.length, 2); const p = w.t.max_pushes[1]; assert.deepEqual([p.kind, p.project_id, p.status, p.next_on], ["ask", "job1", "open", DAY]); assert.match(p.ask, /John told me.*13th works/); w.back();
  w = world({ asks: [A("1", { kind: "get_quote", quote_id: "q" })], quotes: [{ id: "q", project_id: "job1", subcontractor_id: "s1", trade: "plumbing", amount: null, status: "awaiting_reply" }] }); c = await w.take(out([{ push: "1" }]));
  assert.match(await c.run(say()), /NOT WRITTEN DOWN/); assert.match(await c.run(say({ price: 9700 })), /in writing/); assert.equal(w.t.quote_requests[0].amount, null); assert.match(w.t.quote_requests[0].notes, /\$9,700/); assert.match(w.t.max_pushes[1].ask, /\$9,700 for the plumbing/); w.back();
});
on("later waits for his day, no goes to the project manager, and a save that broke is not lost", async () => {
  let w = world(), c = await w.take(out([{ push: "1" }])); await c.run(say({ answer: "later", day: "2027-01-08" })); assert.deepEqual([w.t.max_pushes[0].status, w.t.max_pushes[0].next_on, w.t.max_pushes.length], ["open", "2027-01-08", 1]); assert.match(await c.run(say()), /^Written down/); assert.equal(w.t.max_pushes[0].status, "done"); w.back();
  w = world(); c = await w.take(out([{ push: "1" }])); await c.run(say({ answer: "no", said: "Too busy." })); assert.equal(w.t.max_pushes[0].status, "no"); assert.match(w.t.max_pushes[1].ask, /can't do it at Breen/); w.back();
  w = world({ noInsert: "max_pushes" }); c = await w.take(out([{ push: "1" }])); assert.match(await c.run(say()), /NOT WRITTEN/); assert.equal(w.t.max_pushes[0].status, "open");
});
on("when he calls us back he is known and asked, and nobody else gets his list", async () => {
  const w = world(); assert.equal((await w.asked("+19784300049")).key, "sub:s1"); assert.equal(await w.asked("+16175550100"), null);
  assert.match((await w.take(out([], { slot: "in-1" }))).brief, /They called you/);
  for (const o of [{ slot: "in-1", person_key: "sub:s2" }, { slot: "in-1", person_key: "unknown:+1" }, { slot: "ask-1" }, { slot: "in-1", can_do: {} }]) assert.equal(await w.take(out([], o)), undefined);
});
test("with a sub he can take a price but never say one, and the other rules stay", () => {
  const t = words.subTalker(talk.TALKER); assert.notEqual(t, talk.TALKER); assert.match(t, /Never say a number of your own/); assert.doesNotMatch(t, /Do not talk about prices/); assert.match(t, /don't discuss other subs/); assert.match(t, /leave the call with the answer/);
});
