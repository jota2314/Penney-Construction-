// Max studies the business by himself: what he brings up, and the one call he may make in the morning. Pretend database and phone. node --test scripts/phone-study.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url), ts = require("typescript");
const src = (f, req = () => ({})) => { const m = { exports: {} }; new Function("module", "exports", "require", ts.transpileModule(readFileSync(new URL(`../src/lib/calls/${f}.ts`, import.meta.url), "utf8"), { compilerOptions: { module: 1, target: 9, esModuleInterop: true } }).outputText)(m, m.exports, req); return m.exports; };
const study = src("study"), ID = "22222222-2222-4222-8222-222222222222";
const S = (o = {}) => ({ id: ID, day: "2027-01-04", status: "done", ended_at: "2027-01-04T11:15:00Z", called_at: null, question: "Do you like Mondays for inspections?", today: [{ job: "Breen", say: "The Breen steel has to be ordered today.", why: "board 12/31", urgent: true }, { job: "Rand", say: "Rand needs a plumber.", why: "log" }], owed: [{ who: "John", what: "plumbing quote", job: "Tibbetts", since: "2026-12-28" }], knows: [{ about: "Leo", fact: "Answers by text", source: "call" }], ...o });
function world(o = {}) {
  process.env.NODE_ENV = o.env ?? "production";
  const him = { key: "employee:j", name: "Jorge B", role: "office", phone: "+19785550100", email: "j@x" }, rung = [], studies = [S(o.study)], calls = [...(o.calls ?? [])];
  const from = (name) => {
    const f = []; let op, body, one = false; const rows = { max_pushes: o.pushes ?? [], max_study: studies, schedule_calls: calls, app_settings: o.off ? [{ key: "max_morning_call", value: "off" }] : [] }[name];
    const run = () => { if (op === "insert") { const r = { id: "c1", ...body }; calls.push(r); return { data: r, error: null }; } const hit = rows.filter((r) => f.every((x) => x(r))); if (op === "update") hit.forEach((r) => Object.assign(r, body)); return { data: structuredClone(one ? hit[0] ?? null : hit), error: null }; };
    const q = { select: () => q, insert: (b) => (op = "insert", body = b, q), update: (b) => (op = "update", body = b, q), eq: (k, v) => (f.push((r) => r[k] === v), q), neq: (k, v) => (f.push((r) => r[k] !== v), q), is: (k, v) => (f.push((r) => (r[k] ?? null) === v), q), in: (k, v) => (f.push((r) => v.includes(r[k])), q), gte: (k, v) => (f.push((r) => r[k] >= v), q), order: () => q, limit: () => q, single: () => (one = true, q), maybeSingle: () => (one = true, q), then: (a, b) => Promise.resolve().then(run).then(a, b) };
    return q;
  };
  const day = (d, n) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
  const mods = {
    "@/lib/sub-portal/et-day": { todayET: () => "2027-01-04", addDays: day, etParts: () => ({ hour: o.hour ?? 7 }), etTimeLabel: () => "7:30 AM" },
    "@/lib/tomorrow/propose": { planContext: async () => ({ jobs: [] }) }, "@/lib/tomorrow/run": { workDateAfter: (d) => day(d, o.holiday ? 2 : 1) },
    "./can": { isHim: (p) => p === him, isBoss: (p) => p === him, canDo: () => ({ jobs: [], people: [], sure: true }), cameOf: () => [] }, "./log": { recentCalls: async () => structuredClone(calls) }, "./texts": { canText: async () => new Set() },
    "./look": { callVoice: async () => "v", reachable: async () => [him], officePeople: async () => [] }, "./talk": { brief: () => "b", briefBoss: () => "", emailGate: () => () => ({}) }, "./main-words": { listenFor: () => [] }, "./twilio": { placeCall: async (to) => { rung.push(to); return "CA1"; } },
  };
  const x = src("orders", (n) => mods[n] ?? {}), admin = { from };
  return { admin, call: (id = ID) => x.studyCall(admin, id), rung, calls, studies };
}
test("something that can't wait rings Jorge, one time that day, and nobody else", async () => {
  const w = world(); assert.equal(await w.call(), "called"); assert.deepEqual(w.rung, ["+19785550100"]); assert.equal(w.calls[0].slot, "day-2027-01-04"); assert.ok(w.studies[0].called_at);
  await w.call(); assert.equal(w.rung.length, 1);
});
test("two knocks at once are one call", async () => { const w = world(); await Promise.all([w.call(), w.call()]); assert.equal(w.rung.length, 1); });
test("he stays quiet when it can wait, it's the wrong time, a day off, turned off, already talked, or not the live app", async () => {
  const today = S().today;
  for (const o of [{ study: { today: [{ ...today[0], urgent: false }] } }, { study: { today: [] } }, { study: { day: "2027-01-01" } }, { study: { status: "failed" } }, { hour: 6 }, { hour: 12 }, { holiday: true }, { off: true }, { env: "test" }, { calls: [{ id: "x", person_key: "employee:j", created_at: "2027-01-04T12:00:00Z" }] }]) { const w = world(o); assert.notEqual(await w.call(), "called"); assert.equal(w.rung.length, 0, JSON.stringify(o)); }
  const w = world(); await w.call("33333333-3333-4333-8333-333333333333"); assert.equal(w.rung.length, 0);
});
test("he brings up what he found, and not again what they already talked about", async () => {
  const now = Date.parse("2027-01-04T15:00:00Z"), call = (by, text) => ({ id: "p", person_key: "employee:j", created_at: "2027-01-04T12:31:00Z", transcript: [{ by, text }] });
  const fresh = await study.studyFor(world().admin, ["employee:j"], "me", now); assert.deepEqual(fresh.told, []);
  const t = study.studyBrief(fresh); assert.match(t, /first gap/); assert.match(t, /Breen steel/); assert.match(t, /John: plumbing quote/); assert.match(t, /His yes first/); assert.match(t, /Leo: Answers by text/); assert.match(t, /never an order/);
  const told = await study.studyFor(world({ calls: [call("agent", "The Breen steel goes in today.")] }).admin, ["employee:j"], "me", now);
  assert.deepEqual(told.told, ["The Breen steel has to be ordered today."]); assert.match(study.studyBrief(told).split("already talked")[1], /Breen steel/);
  assert.deepEqual((await study.studyFor(world({ calls: [call("person", "What about Breen?")] }).admin, ["employee:j"], "me", now)).told, []);
});
test("Jorge hears what is being pushed, and a stuck one, by who runs the job", async () => {
  const p = (status, goal, o = {}) => ({ status, goal, tries: 0, answer: null, updated_at: "2027-01-04T10:00:00Z", projects: { name: "Rand Kitchen", pm: { full_name: "Howie C" } }, ...o });
  const t = study.studyBrief(await study.studyFor(world({ pushes: [p("open", "Send change order 7.", { tries: 2 }), p("stuck", "Order steel."), p("sending", "Send change order 8."), p("dropped", "Old thing.")] }).admin, [], "me", Date.parse("2027-01-04T15:00:00Z")));
  assert.match(t, /Rand Kitchen, Howie: Send change order 7\. Asked 2 times/); assert.match(t, /Order steel\. STUCK/); assert.match(t, /change order 8\. It was going out when the call broke/); assert.doesNotMatch(t, /Old thing/);
});
test("an old study is not news, and the opening is the thing itself", async () => {
  assert.equal(await study.studyFor(world().admin, [], "me", Date.parse("2027-01-12T15:00:00Z")), null);
  assert.equal(study.openingDay("Jorge", S()), "Morning Jorge, it's Max. The Breen steel has to be ordered today."); assert.match(study.openingDay("Jorge", null), /one thing/);
});
