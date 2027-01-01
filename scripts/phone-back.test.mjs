// Max rings Jorge back only when he asked for it on that call, and not at all after he says stop. node --test scripts/phone-back.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const ts = createRequire(import.meta.url)("typescript");
const src = (f, req = () => ({})) => { const m = { exports: {} }; new Function("module", "exports", "require", ts.transpileModule(readFileSync(new URL(`../src/lib/calls/${f}.ts`, import.meta.url), "utf8"), { compilerOptions: { module: 1, target: 9, esModuleInterop: true } }).outputText)(m, m.exports, req); return m.exports; };
const w = src("back-words"), he = (...t) => t.map((text) => ({ by: "person", text })), max = (text) => ({ by: "agent", text });
const YES = ["Yeah. Call me back when you're done. Right here.", "Call me when it's ready", "Yeah. Come hey. Call me back when you're actually ready, when you know everything."];
const NO = ["Can you forget that? And don't call me for that stuff.", "Can you please just stop calling for tonight?", "I'll call you back, like, in 30 minutes.", "What's up? Why are calling me again?", "Alright, Max."];
test("his own words from 12/31", () => { for (const t of YES) assert.equal(w.wantsCall(he(t)), true, t); for (const t of NO) assert.equal(w.wantsCall(he(t)), false, t); assert.equal(w.wantsCall([max("Call me back when you're done")]), false); assert.equal(w.wantsCall(he(YES[0], NO[0])), false); assert.equal(w.saidStop([he(NO[1]), he("hey")]), true); assert.equal(w.saidStop([he(NO[1]), he(YES[0])]), false); assert.equal(w.saidStop([he("hey"), null]), false); });
test("the computer finishing rings him only then", async () => {
  process.env.NODE_ENV = "production";
  const go = async (turns, more = []) => {
    const rung = [], call = { id: "c", person_key: "j", person_name: "Jorge", can_do: { sure: true }, status: "done", transcript: turns, created_at: "2027-01-04T15:00:00Z", updated_at: "2027-01-04T15:00:00Z" }, rows = [call, ...more.map((t, i) => ({ ...call, id: `m${i}`, transcript: t, created_at: `2027-01-04T16:0${i}:00Z` }))];
    const q = { select: () => q, eq: () => q, insert: () => q, update: () => q, single: () => q, maybeSingle: async () => ({ data: { id: "w", call_id: "c", status: "done", told_at: null, ended_at: new Date().toISOString() } }), then: (a) => a({ data: { id: "new" }, error: null }) };
    const x = src("orders", (n) => ({ "./back-words": w, "@/lib/sub-portal/et-day": { todayET: () => "2027-01-04", addDays: () => "", etParts: () => ({ hour: 12 }), etTimeLabel: () => "" }, "@/lib/tomorrow/run": { workDateAfter: (d) => `${d}1` }, "@/lib/tomorrow/propose": { planContext: async () => ({ jobs: [] }) }, "./log": { recentCalls: async () => rows }, "./can": { isBoss: () => false }, "./texts": {}, "./look": { callVoice: async () => "v", reachable: async () => [{ key: "j", name: "Jorge", phone: "+1" }], officePeople: async () => [] }, "./talk": { brief: () => "", emailGate: () => () => ({}) }, "./twilio": { placeCall: async (to) => (rung.push(to), "s") } })[n] ?? {});
    return [await x.computerCallBack({ from: () => q }, "w"), rung.length];
  };
  assert.deepEqual(await go(he(YES[0])), ["called", 1]); assert.equal((await go(he("Save that rule.")))[1], 0); assert.equal((await go(null))[1], 0); assert.equal((await go(he(YES[0]), [he(NO[1])]))[1], 0);
});
