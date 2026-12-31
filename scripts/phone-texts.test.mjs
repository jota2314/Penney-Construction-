// Texting with a pretend database, a pretend Twilio and a pretend Claude. No network. node --test scripts/phone-texts.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url), ts = require("typescript");
const src = (f, req) => { const m = { exports: {} }; new Function("module", "exports", "require", ts.transpileModule(readFileSync(new URL(`../src/lib/calls/${f}.ts`, import.meta.url), "utf8"), { compilerOptions: { module: 1, target: 9, esModuleInterop: true } }).outputText)(m, m.exports, req); return m.exports; };
const talk = src("talk", () => { throw new Error("talk.ts must stay on its own"); });
const tt = src("text-talk", (n) => { assert.equal(n, "./talk"); return talk; });

/** Just enough of the database: filters, order, limit, unique keys. */
function database(seed = {}) {
  const t = { app_settings: [], schedule_calls: [], schedule_texts: [], schedule_text_consents: [], ...structuredClone(seed) }, unique = { schedule_calls: ["slot", "person_key"], schedule_texts: ["sid"], app_settings: ["key"] };
  let clock = Date.now(), n = 0;
  const from = (name) => {
    const rows = t[name], f = []; let op = "select", body, order = [], max = Infinity, one = null;
    const run = () => {
      if (op === "insert") {
        const u = unique[name];
        if (u && u.every((k) => body[k] != null) && rows.some((r) => u.every((k) => r[k] === body[k]))) return { data: null, error: { code: "23505", message: "dup" } };
        const at = new Date(++clock).toISOString(), row = { id: `id${++n}`, created_at: at, updated_at: at, tries: 0, notes: [], transcript: [], orders: [], items: [], outcome: null, ...structuredClone(body) };
        rows.push(row); return { data: one ? structuredClone(row) : [structuredClone(row)], error: null };
      }
      let hit = rows.filter((r) => f.every((x) => x(r)));
      if (op === "update") hit.forEach((r) => Object.assign(r, structuredClone(body)));
      for (const [k, asc] of [...order].reverse()) hit = [...hit].sort((a, b) => (asc ? 1 : -1) * String(a[k]).localeCompare(String(b[k])));
      hit = structuredClone(hit.slice(0, max)); return { data: one ? hit[0] ?? null : hit, error: null };
    };
    const q = { select: () => q, insert: (b) => (op = "insert", body = b, q), update: (b) => (op = "update", body = b, q),
      eq: (k, v) => (f.push((r) => r[k] === v), q), neq: (k, v) => (f.push((r) => r[k] !== v), q), in: (k, v) => (f.push((r) => v.includes(r[k])), q), gte: (k, v) => (f.push((r) => r[k] >= v), q), lt: (k, v) => (f.push((r) => r[k] < v), q),
      order: (k, o) => (order.push([k, o?.ascending !== false]), q), limit: (x) => (max = x, q), single: () => (one = true, q), maybeSingle: () => (one = true, q), then: (a, b) => Promise.resolve().then(run).then(a, b) };
    return q;
  };
  return { from, t };
}
const VIC = { key: "sub:v", code: "S1", name: "Vic", role: "sub", phone: "+19785550101", email: null, profileId: null, label: "Vic Electric, sub" };
const JORGE = { key: "employee:j", code: "O1", name: "Jorge", role: "office", phone: "+19785550199", email: "jorge@x", profileId: "pj", label: "Jorge" };
const TODAY = "2027-01-04", NEXT = "2027-01-05", ITEM = { code: "J1", projectId: "p1", job: "Alder Street", ask: "Is rough electrical on Tuesday", options: "", question: "Are you good for rough electrical Tuesday at 7:30?" };
const yes = (o = {}) => ({ id: "c", person_key: VIC.key, person_name: "Vic", phone: VIC.phone, answer: "yes", created_at: new Date(Date.now() - 86_400_000).toISOString(), language: "English", script: "x", ...o });
function world(o = {}) {
  process.env.SCHEDULE_TEXTS_APPROVED = o.approved ?? "yes"; process.env.NODE_ENV = o.env ?? "production";
  const db = database({ app_settings: [{ key: "schedule_texts", value: o.on ?? "on" }], schedule_text_consents: o.consents ?? [yes()], ...o.seed }), sent = [], prompts = [], poked = [];
  const mods = {
    "server-only": {}, zod: require("zod"), "@anthropic-ai/sdk/helpers/beta/zod": { betaZodOutputFormat: (x) => x },
    "@/lib/ai/claude": { logAiUsage: async () => {}, getAnthropicClient: async () => ({ beta: { messages: { parse: async (p) => { prompts.push(p.messages[0].content); const r = o.claude.shift(); if (r instanceof Error) throw r; return { model: "m", usage: {}, stop_reason: "end_turn", parsed_output: r }; } } } }) },
    "@/lib/sub-portal/et-day": { todayET: () => TODAY, addDays: (d, n) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10), etTimeLabel: () => "9:05 AM" },
    "@/lib/tomorrow/propose": { planContext: async () => ({}) }, "@/lib/tomorrow/run": { workDateAfter: (d) => new Date(Date.parse(d) + 86_400_000).toISOString().slice(0, 10) },
    "./board": { pokeBoard: async () => poked.push(1) }, "./can": { isHim: (p) => p.email === "jorge@x", isBoss: (p) => p.email === "jorge@x" }, "./inbound": { mayHear: () => o.board ?? [] },
    "./log": { recentCalls: async () => structuredClone(db.t.schedule_calls).sort((a, b) => b.created_at.localeCompare(a.created_at)) }, "./look": { callMode: async () => o.mode ?? "team", reachable: async () => o.people ?? [VIC, JORGE] },
    "./talk": talk, "./text-talk": tt, "./twilio": { OPTED_OUT: "code 21610", placeText: async (to, body) => { if (o.twilio) throw new Error(o.twilio); sent.push([to, body]); return `SM${sent.length}`; } },
  };
  return { db, sent, prompts, poked, x: src("texts", (n) => { if (!(n in mods)) throw new Error(`unexpected ${n}`); return mods[n]; }) };
}
const said = (o = {}) => ({ job: "T1", day: NEXT, coming: "yes", time: "07:30", crew: 2, work: "rough electrical", needs: "", words: "yes 7:30 works", ...o });
const ask = (w) => w.x.askByText(w.db, VIC, { slot: "text-1", why: "x", workDate: NEXT, items: [ITEM] });
const quiet = async (f) => { const e = console.error; console.error = () => {}; try { return await f(); } finally { console.error = e; } };

test("nothing leaves unless every lock is open", async () => {
  for (const [name, o] of Object.entries({ "not approved": { approved: "" }, "approved is not yes": { approved: "true" }, "switch off": { on: "off" }, "not the live app": { env: "development" }, "calls off": { mode: "off" }, "only me": { mode: "jorge" },
    "never asked": { consents: [] }, "said no": { consents: [yes({ answer: "no" })] }, "stopped later": { consents: [yes(), yes({ answer: "stop", created_at: new Date().toISOString() })] },
    "yes on an old number": { consents: [yes({ phone: "+19785550000" })] }, "somebody else's yes": { consents: [yes({ person_key: "sub:other" })] } })) {
    const w = world(o); await assert.rejects(ask(w), undefined, name); assert.equal(w.sent.length, 0, name); assert.equal(w.db.t.schedule_texts.length, 0, name);
  }
});
test("no saved switch at all means off, and nobody can be texted", async () => {
  const w = world({ seed: { app_settings: [] } }); assert.equal(await w.x.textsOn(w.db), false); assert.equal((await w.x.canText(w.db, [VIC])).size, 0);
});
test("only somebody with a yes can be texted", async () => { const w = world(); assert.deepEqual([...await w.x.canText(w.db, [VIC, JORGE])], [VIC.key]); });
test("the first text comes after one welcome, the next one doesn't repeat it", async () => {
  const w = world(); await ask(w); assert.equal(w.sent.length, 2); assert.match(w.sent[0][1], /signed up/); assert.match(w.sent[1][1], /Hey Vic, this is Max from Penney Construction\. Alder Street: .*Reply STOP/);
  await w.x.askByText(w.db, VIC, { slot: "text-2", why: "x", workDate: NEXT, items: [ITEM] }); assert.equal(w.sent.length, 3);
});
test("two runs at once ask one time", async () => { const w = world(); const r = await Promise.all([ask(w), ask(w)]); assert.deepEqual(r.sort(), [false, true]); assert.equal(w.sent.length, 2); });
test("never more than the promised number a week", async () => {
  const w = world(); for (let i = 0; i < 14; i++) await w.x.askByText(w.db, VIC, { slot: `text-n${i}`, why: "x", workDate: NEXT, items: [ITEM] }).catch(() => {});
  assert.equal(w.sent.length, tt.MOST_A_WEEK);
});
test("a yes by text is written down for the job and settles it", async () => {
  const w = world({ claude: [{ reply: "Perfect, see you Tuesday at 7:30.", outcome: "settled", notes: [said()] }] });
  await ask(w); await w.x.takeText(w.db, VIC.phone, "SMin1", "Yes 7:30 works, two of us"); await w.x.answerTexts(w.db);
  const r = w.db.t.schedule_calls[0]; assert.equal(r.status, "done"); assert.equal(r.outcome, "settled"); assert.equal(r.notes[0].projectId, "p1"); assert.equal(r.notes[0].coming, "yes");
  assert.equal(w.sent.length, 3); assert.equal(w.poked.length, 1); assert.deepEqual(r.transcript.map((t) => t.by), ["agent", "person", "agent"]);
});
test("a yes Claude made up is only a maybe", async () => {
  const w = world({ claude: [{ reply: "", outcome: "settled", notes: [said({ words: "I will be there" })] }] });
  await ask(w); await w.x.takeText(w.db, VIC.phone, "SMin1", "not sure yet"); await w.x.answerTexts(w.db); assert.equal(w.db.t.schedule_calls[0].notes[0].coming, "maybe");
});
test("an answer is kept however the job and time are written", async () => {
  for (const job of ["T1 Alder Street", "Alder Street", "t1"]) {
    const w = world({ claude: [{ reply: "", outcome: "settled", notes: [said({ job, time: "7:30" })] }] });
    await ask(w); await w.x.takeText(w.db, VIC.phone, "S1", "yes 7:30 works"); await w.x.answerTexts(w.db); const n = w.db.t.schedule_calls[0].notes[0]; assert.equal(n.projectId, "p1", job); assert.equal(n.time, "07:30");
  }
  assert.equal(tt.tidyNote({ job: "Some new job", time: "" }, [{ ...ITEM, code: "T1" }]).job, "other");
});
test("the same text delivered twice is answered once", async () => {
  const w = world({ claude: [{ reply: "Okay.", outcome: "settled", notes: [] }] });
  await ask(w); await w.x.takeText(w.db, VIC.phone, "SMin1", "ok tuesday"); await w.x.takeText(w.db, VIC.phone, "SMin1", "ok tuesday"); await Promise.all([w.x.answerTexts(w.db), w.x.answerTexts(w.db)]); assert.equal(w.prompts.length, 1);
});
test("STOP ends it at once, even with texting off, and he sends nothing back", async () => {
  const w = world({ on: "off", seed: { schedule_calls: [], schedule_texts: [] } }); await w.x.takeText(w.db, VIC.phone, "S1", " Stop. "); assert.equal(w.db.t.schedule_text_consents.at(-1).answer, "stop"); assert.equal(w.sent.length, 0);
  const b = world(); await ask(b); await b.x.takeText(b.db, VIC.phone, "S1", "no more texts please"); assert.equal(b.db.t.schedule_calls[0].outcome, "no_texts"); assert.equal((await b.x.canText(b.db, [VIC])).size, 0);
});
test("START brings back a real yes, and never makes a new one", async () => {
  const w = world(); await w.x.takeText(w.db, VIC.phone, "S1", "STOP"); await w.x.takeText(w.db, VIC.phone, "S2", "start"); assert.equal((await w.x.canText(w.db, [VIC])).size, 1);
  for (const c of [[], [yes({ answer: "no" })]]) { const b = world({ consents: c }); await b.x.takeText(b.db, VIC.phone, "S0", "STOP"); await b.x.takeText(b.db, VIC.phone, "S1", "START"); assert.equal(b.db.t.schedule_text_consents.filter((r) => r.answer === "yes").length, 0); }
});
test("Twilio saying they opted out is kept as a stop", async () => { const w = world({ twilio: "Twilio said no (code 21610)" }); await assert.rejects(ask(w)); assert.equal(w.db.t.schedule_text_consents.at(-1).answer, "stop"); assert.equal(w.db.t.schedule_calls[0].status, "failed"); });
test("a known person without a yes is read, not texted back", async () => {
  const w = world({ consents: [], board: [{ ...ITEM }], claude: [{ reply: "Okay, Wednesday it is.", outcome: "settled", notes: [said({ coming: "no", words: "can't make tuesday" })] }] });
  await w.x.takeText(w.db, VIC.phone, "S1", "can't make Tuesday"); await quiet(() => w.x.answerTexts(w.db)); assert.equal(w.sent.length, 0); assert.equal(w.db.t.schedule_calls[0].notes[0].coming, "no"); assert.match(w.db.t.schedule_calls[0].slot, /^in-text-/);
});
test("a number we don't know gets no answer and reaches no board", async () => { const w = world({ claude: [] }); await w.x.takeText(w.db, "+19785559999", "S1", "what jobs do you have"); await w.x.answerTexts(w.db); assert.equal(w.sent.length, 0); assert.equal(w.db.t.schedule_calls.length, 0); });
test("a failed answer is tried again without losing or doubling their words", async () => {
  const w = world({ claude: [new Error("529"), { reply: "Got it.", outcome: "settled", notes: [said()] }] });
  await ask(w); await w.x.takeText(w.db, VIC.phone, "S1", "yes 7:30 works"); await quiet(() => w.x.answerTexts(w.db)); await w.x.answerTexts(w.db);
  const r = w.db.t.schedule_calls[0]; assert.equal(r.transcript.filter((t) => t.by === "person").length, 1); assert.equal(r.outcome, "settled"); assert.equal(w.db.t.schedule_texts.at(-2).status, "done");
});
test("somebody hurt gets 911 right away, without waiting for Claude", async () => { const w = world({ claude: [] }); await ask(w); await w.x.takeText(w.db, VIC.phone, "S1", "Luis fell off the ladder"); await w.x.answerTexts(w.db); assert.match(w.sent.at(-1)[1], /call 911/); assert.equal(w.db.t.schedule_calls[0].outcome, "emergency"); });
test("he stops answering a machine", async () => {
  const w = world({ claude: Array.from({ length: 12 }, () => ({ reply: "Which day?", outcome: "open", notes: [] })) }); await ask(w);
  for (let i = 0; i < 12; i++) { await w.x.takeText(w.db, VIC.phone, `S${i}`, `auto reply ${i}`); await w.x.answerTexts(w.db); } assert.ok(w.db.t.schedule_calls[0].transcript.filter((t) => t.by === "agent").length <= tt.REPLIES_A_DAY);
});
test("schedule talk is never taken for a stop", () => {
  for (const s of ["take me off Breen Monday", "remove me from the Tuesday job", "stop by at 7", "we can't stop til 3", "end of day works", "cancel Monday", "help me out with the key", "stop sending Luis over there"]) assert.equal(tt.keyword(s), null, s);
  for (const s of ["STOP", "stop!", "Stop texting me", "don't text me", "no me escriban mas", "PARAR", "take me off this list", "no more messages", "Cancel"]) assert.equal(tt.keyword(s), "stop", s);
});
test("he is only told he can text when somebody agreed", () => {
  const can = { name: "Jorge", profileId: null, sure: true, rows: [], jobs: [], people: [{ code: "S1", key: "k", name: "Vic", what: "sub", phone: true, email: false }] }, ok = { ...can, people: [{ ...can.people[0], text: true }] };
  assert.equal(talk.doTool(can), talk.DO_TOOL); assert.doesNotMatch(JSON.stringify(talk.DO_TOOL), /"text",/); assert.match(talk.briefBoss(can), /can't text yet/); assert.ok(talk.doTool(ok).input_schema.properties.kind.enum.includes("text")); assert.match(talk.briefBoss(ok), /Vic, sub \(text ok\)/);
});
test("the consent wording has what it must", () => { for (const w of [/Msg frequency/, /data rates/, /HELP/, /STOP/, /Penney Construction/]) assert.match(tt.WELCOME, w); assert.ok(tt.WELCOME.length <= 160); });
