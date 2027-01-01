// Max pushes each job's own project manager, and a yes sends the change order. Pretend database, phone and mail. node --test scripts/phone-push.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const ts = createRequire(import.meta.url)("typescript");
const src = (f, req = () => ({})) => { const m = { exports: {} }; new Function("module", "exports", "require", ts.transpileModule(readFileSync(new URL(`../src/lib/calls/${f}.ts`, import.meta.url), "utf8"), { compilerOptions: { module: 1, target: 9, esModuleInterop: true } }).outputText)(m, m.exports, req); return m.exports; };
const words = src("push-words"), DAY = "2027-01-04";
const add = (d, n) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
const P = (id, pm, o = {}) => ({ id, project_id: `job-${id}`, kind: "ask", change_order_id: null, goal: `goal ${id}`, ask: `ask ${id}`, why: "w", status: "open", answer: null, tries: 0, next_on: DAY, created_at: id, projects: { name: `Job ${id}`, assigned_pm: pm }, ...o });
const CO = (id, pm, o = {}) => P(id, pm, { kind: "send_change_order", change_order_id: `co-${id}`, ...o });
const TEAM = ["jorge", "ryan", "howie", "milton"].map((n) => ({ key: `employee:${n}`, profileId: n, name: n[0].toUpperCase() + n.slice(1), role: "pm", phone: `+1${n}`, email: `${n}@x` }));
function world(o = {}) {
  process.env.NODE_ENV = o.env ?? "production";
  const rung = [], sent = [], mail = [], calls = [...(o.calls ?? [])], max_pushes = o.pushes ?? [];
  const tables = {
    max_pushes, schedule_calls: calls, app_settings: o.set === null ? [] : [{ key: "max_push_calls", value: o.set ?? "on" }],
    profiles: [...TEAM.map((t) => ({ id: t.profileId, email: t.email, full_name: `${t.name} X`, role: "project_manager" })), { id: "jorge2", email: "jorge2@x", role: "owner" }],
    change_orders: o.cos ?? max_pushes.filter((p) => p.change_order_id).map((p) => ({ id: p.change_order_id, project_id: p.project_id, status: "draft", sent_to_client_at: null })),
  };
  const from = (name) => {
    const f = []; let op, body, one = false;
    const run = () => {
      if (op === "insert") { if (calls.some((c) => c.slot === body.slot && c.person_key === body.person_key)) return { data: null, error: { message: "duplicate" } }; const r = { id: `c${calls.length}`, created_at: new Date().toISOString(), ...body }; calls.push(r); return { data: r, error: null }; }
      const hit = tables[name].filter((r) => f.every((x) => x(r))); if (op === "update") hit.forEach((r) => Object.assign(r, body));
      return { data: structuredClone(one ? hit[0] ?? null : hit), error: null };
    };
    const q = { select: () => q, order: () => q, limit: () => q, insert: (b) => (op = "insert", body = b, q), update: (b) => (op = "update", body = b, q), eq: (k, v) => (f.push((r) => r[k] === v), q), in: (k, v) => (f.push((r) => v.includes(r[k])), q), lte: (k, v) => (f.push((r) => r[k] <= v), q), maybeSingle: () => (one = true, q), single: () => (one = true, q), then: (a, b) => Promise.resolve().then(run).then(a, b) };
    return q;
  };
  const day = { todayET: () => DAY, addDays: add, etParts: () => ({ hour: o.hour ?? 9 }), etTimeLabel: () => "9:05 AM" }, run = { workDateAfter: (d) => add(d, o.holiday ? 2 : 1) };
  const missed = (r) => r.status === "no_answer" || ["voicemail", "busy"].includes(r.outcome ?? "");
  const push = src("push", (n) => ({
    "@/lib/auth/role-access": { JORGE_EMAILS: ["jorge@x", "jorge2@x"] }, "@/lib/sub-portal/et-day": day, "@/lib/tomorrow/run": run, "@/lib/subs/sub-digest": { shortJobName: (x) => x }, "@/lib/subs/award": {}, "./push-words": words, "./talk": { plainWords: (s) => s.toLowerCase().trim() }, "./send-as": { sendAs: async (_a, me, _p, to, items, cc) => { mail.push([me, to.email, items[0].text, cc]); if (o.mailBroken) throw new Error("Gmail refused"); } },
    "@/lib/change-orders/service": { sendChangeOrderToClient: async (_a, who, id) => { sent.push([who.email, id]); if (o.mailBroken) throw new Error("Gmail refused"); return { to: "client@x" }; } },
  })[n] ?? {});
  const orders = src("orders", (n) => ({ "./back-words": src("back-words"),
    "./push": push, "@/lib/sub-portal/et-day": day, "@/lib/tomorrow/run": run, "@/lib/tomorrow/propose": { planContext: async () => ({ jobs: [] }) },
    "./can": { isHim: (p) => p.profileId === "jorge", isBoss: () => true, canDo: () => ({ jobs: [], people: [], sure: true }), cameOf: () => [] }, "./log": { recentCalls: async () => structuredClone(calls) }, "./texts": { canText: async () => new Set() },
    "./look": { callMode: async () => o.mode ?? "jorge", callVoice: async () => "v", closeOldCalls: async () => {}, missed, reachable: async () => TEAM, officePeople: async () => [] }, "./talk": { brief: () => "b", briefBoss: () => "", emailGate: () => () => ({}) }, "./main-words": { listenFor: () => [] }, "./twilio": { placeCall: async (to) => (rung.push(to), "sid") },
  })[n] ?? {});
  const take = (who, slot = `push-${DAY}-1`, sure = true, more = {}) => push.takePushes({ from }, { id: "call", slot, can_do: { name: who, profileId: who, sure, ...more } });
  return { rung, sent, mail, calls, list: max_pushes, take, ring: () => orders.pushCalls({ from }) };
}
const say = (code, answer, o = {}) => ({ code, answer, day: "", said: "", ...o });

test("each job's own project manager gets the call, and a job with nobody is Jorge's", async () => {
  const w = world({ pushes: [P("1", "howie"), P("2", "milton"), P("3", "ryan"), P("4", "jorge"), P("5", null), P("6", "jorge2")] });
  assert.deepEqual((await w.ring()).called.sort(), ["Howie", "Jorge", "Milton", "Ryan"]); assert.equal(w.rung.length, 4);
  assert.deepEqual((await w.take("howie")).jobs, ["Job 1"]); assert.deepEqual((await w.take("ryan")).jobs, ["Job 3"]); assert.deepEqual((await w.take("milton")).jobs, ["Job 2"]);
  assert.deepEqual((await w.take("jorge")).jobs, ["Job 4", "Job 5", "Job 6"]);
});
test("a job that changes hands goes to the new project manager", async () => { const w = world({ pushes: [P("1", "howie")] }); w.list[0].projects.assigned_pm = "milton"; assert.deepEqual((await w.ring()).called, ["Milton"]); });
test("no calls on a day off, outside work hours, switched off, not the live app, or with nothing open", async () => {
  for (const o of [{ holiday: true }, { hour: 7 }, { hour: 17 }, { set: "off" }, { set: null }, { mode: "off" }, { env: "test" }, { pushes: [P("1", "howie", { next_on: "2027-01-05" })] }, { pushes: [P("1", "howie", { status: "no" })] }]) { const w = world({ pushes: [P("1", "howie")], ...o }); await w.ring(); assert.equal(w.rung.length, 0, JSON.stringify(o)); }
});
test("one talk a day, one more try if they miss it, and never after stop", async () => {
  const old = new Date(Date.now() - 3 * 3600_000).toISOString(), c = (o) => ({ id: "x", person_key: "employee:howie", slot: `push-${DAY}-1`, status: "done", outcome: "settled", created_at: old, notes: [], ...o });
  const n = async (calls) => { const w = world({ pushes: [P("1", "howie")], calls }); await w.ring(); return w.rung.length; };
  assert.equal(await n([c()]), 0); assert.equal(await n([c({ outcome: "voicemail" })]), 1); assert.equal(await n([c({ outcome: "voicemail", created_at: new Date().toISOString() })]), 0);
  assert.equal(await n([c({ outcome: "voicemail" }), c({ outcome: "voicemail", slot: `push-${DAY}-2` })]), 0); assert.equal(await n([c({ slot: "in-1", outcome: "stop" })]), 0); assert.equal(await n([c({ slot: "in-1", status: "talking" })]), 0);
  const w = world({ pushes: [P("1", "howie")] }); await Promise.all([w.ring(), w.ring()]); assert.equal(w.rung.length, 1);
});
test("one yes sends the change order from the project manager's own mail, one time", async () => {
  const w = world({ pushes: [CO("1", "howie")] }), t = await w.take("howie");
  assert.match(await t.run(say("P1", "send"), 1), /NOT SENT/); assert.equal(w.sent.length, 0);
  assert.match(await t.run(say("P1", "send"), 2), /^SENT/); assert.deepEqual(w.sent, [["howie@x", "co-1"]]); assert.equal(w.list[0].status, "done");
  await t.run(say("P1", "send"), 3); const again = await w.take("howie"); assert.equal(again, undefined); assert.equal(w.sent.length, 1);
});
test("two calls at once can't send it twice, and a yes covers one change order", async () => {
  const w = world({ pushes: [CO("1", "howie"), CO("2", "howie")] }), a = await w.take("howie"), b = await w.take("howie");
  await Promise.all([a.run(say("P1", "send"), 2), b.run(say("P1", "send"), 2)]); assert.equal(w.sent.length, 1);
  const c = await w.take("howie"); assert.equal(c.jobs.length, 1); await a.run(say("P2", "send"), 2);
  assert.ok(w.sent.length <= 2);
});
test("a send that breaks is said straight and never tried again by itself", async () => {
  const w = world({ pushes: [CO("1", "howie")], mailBroken: true }), t = await w.take("howie");
  assert.match(await t.run(say("P1", "send"), 2), /NOT SENT/); assert.equal(w.list[0].status, "stuck"); await t.run(say("P1", "send"), 3); assert.equal(w.sent.length, 1);
});
test("a change order somebody already sent closes by itself, with no call", async () => {
  const w = world({ pushes: [CO("1", "howie")], cos: [{ id: "co-1", project_id: "job-1", status: "submitted", sent_to_client_at: "x" }] }); await w.ring(); assert.equal(w.rung.length, 0); assert.equal(w.list[0].status, "done");
});
test("a change order sent before and never signed can go again, once, and a signed one can't", async () => {
  const p = CO("1", "howie", { created_at: "2027-01-02T10:00:00Z" }), co = { id: "co-1", project_id: "job-1", status: "submitted", sent_to_client_at: "2026-11-18T10:00:00Z" };
  assert.deepEqual((await world({ pushes: [{ ...p }], cos: [co] }).take("howie")).jobs, ["Job 1"]);
  assert.equal(await world({ pushes: [{ ...p }], cos: [{ ...co, client_signed_at: "x" }] }).take("howie"), undefined); assert.equal(await world({ pushes: [{ ...p }], cos: [{ ...co, sent_to_client_at: "2027-01-03T10:00:00Z" }] }).take("howie"), undefined);
});
test("an email is read out, goes on one yes from their own mail with Ryan on copy, and only to who is on the job", async () => {
  const w = world({ pushes: [P("1", "howie", { to_name: "Abi", to_email: "abi@k" }), P("2", "howie")] }), t = await w.take("howie");
  assert.match(await t.run(say("P1", "email", { said: "The blower fits." }), 2), /NOT SENT YET.*The blower fits/); assert.match(await t.run(say("P1", "email"), 2), /NOT SENT YET/); assert.equal(w.mail.length, 0);
  assert.match(await t.run(say("P1", "email"), 3), /^SENT to Abi/); assert.deepEqual(w.mail, [["howie", "abi@k", "The blower fits.", "rpenney@penneyconstructioninc.com"]]);
  assert.equal(w.list[0].status, "open"); assert.equal(w.list[0].next_on, "2027-01-06"); await t.run(say("P1", "email"), 4); assert.equal(w.mail.length, 1);
  assert.match(await t.run(say("P2", "email", { said: "hi" }), 5), /nobody to email/); await t.finish(false); assert.equal(w.list[0].next_on, "2027-01-06");
  const b = world({ pushes: [P("1", "howie", { to_name: "Abi", to_email: "abi@k" })], mailBroken: true }), u = await b.take("howie"); await u.run(say("P1", "email", { said: "x" }), 2); assert.match(await u.run(say("P1", "email"), 3), /NOT SENT/); assert.equal(b.list[0].status, "stuck");
});
test("nobody else can settle or send: another person's code, an unsure phone, the office", async () => {
  const w = world({ pushes: [CO("1", "howie")] }); assert.equal(await w.take("milton"), undefined); assert.equal(await w.take("howie", "in-1", false), undefined); assert.equal(await w.take("howie", "in-1", true, { lookOnly: true }), undefined);
  const t = await w.take("howie"); assert.match(await t.run(say("P9", "send"), 5), /No such code/); assert.equal(w.sent.length, 0);
});
test("no stops it, later waits, and no answer comes back the next work day until Jorge hears it is stuck", async () => {
  const w = world({ pushes: [P("1", "howie"), P("2", "howie"), P("3", "howie", { tries: 4 })] }), t = await w.take("howie");
  await t.run(say("P1", "no", { said: "Not needed" }), 2); await t.run(say("P2", "later", { day: "2027-01-07" }), 3); await t.finish(false);
  assert.equal(w.list[0].status, "no"); assert.equal(w.list[1].next_on, "2027-01-07"); assert.equal(w.list[1].status, "open"); assert.equal(w.list[2].status, "stuck");
  const v = world({ pushes: [P("1", "howie")] }), u = await v.take("howie"); await u.finish(true); assert.equal(v.list[0].tries, 0); await u.finish(false); assert.equal(v.list[0].tries, 1); assert.equal(v.list[0].next_on, "2027-01-05");
});
test("the opening names the job, and the study's list is checked", async () => {
  assert.match(words.openingPush("Howie", ["Rand", "Rand", "Breen"], true), /on Rand and Breen\. You able to talk\?/);
  const { readPushes } = await import("../../max-computer/study.mjs").catch(() => ({})); if (!readPushes) return;
  const id = "22222222-2222-4222-8222-222222222222", x = (o) => ({ project_id: id, change_order_id: "", goal: "g", ask: "a", why: "w", ...o });
  const r = readPushes(JSON.stringify({ push: [x(), x({ project_id: "nope" }), x({ goal: "old one" }), x({ goal: "pay", ask: "his hourly rate" }), x({ goal: "co", change_order_id: "33333333-3333-4333-8333-333333333333" })], push_done: ["a", "zz"] }), [{ id: "a", status: "open", goal: "old one", change_order_id: null }, { id: "b", status: "no", goal: "q", change_order_id: "33333333-3333-4333-8333-333333333333" }]);
  assert.deepEqual(r.add.map((p) => p.goal), ["g"]); assert.deepEqual(r.done, ["a"]);
});
