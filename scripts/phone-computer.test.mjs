import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
const read = (f) => readFileSync(new URL(`../src/lib/calls/${f}`, import.meta.url), "utf8");
const js = (s) => ts.transpileModule(s, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const words = await import(`data:text/javascript,${encodeURIComponent(js(read("computer-words.ts")))}`);
globalThis.__w = words;
const src = js(read("computer.ts")).replace(/^import .*$/gm, "");
const { takeComputer } = await import(`data:text/javascript,${encodeURIComponent(`const JORGE_EMAILS=["j@x"];const {computerBrief}=globalThis.__w;\n${src}`)}`);

/** A tiny stand in for the database. */
function fake({ email = "j@x", on = true, work = [] } = {}) {
  const added = [];
  const from = (t) => {
    let patch = null; const f = {};
    const q = {
      select: () => q, gte: () => q, order: () => q, limit: () => q, is: (k) => ((f[`null_${k}`] = 1), q),
      eq: (k, v) => ((f[k] = v), q), in: (k, v) => ((f.ids = v), q), update: (p) => ((patch = p), q),
      insert: async (r) => { added.push(r); work.unshift({ id: `n${added.length}`, status: "new", said: null, session: null, told_at: null, created_at: "", ...r }); return { error: null }; },
      maybeSingle: async () => ({ data: t === "profiles" ? { email } : on ? { seen_at: new Date().toISOString() } : { seen_at: "2020-01-01" } }),
      then: (ok) => {
        let rows = work.filter((w) => (!f.ids || f.ids.includes(w.id)) && (!f.id || w.id === f.id) && (!f.status || w.status === f.status) && (!f.null_told_at || !w.told_at));
        if (patch) rows.forEach((w) => Object.assign(w, patch)); else rows = rows.map((w) => ({ ...w }));
        return Promise.resolve({ data: rows, error: null }).then(ok);
      },
    };
    return q;
  };
  return { admin: { from }, added, work };
}
const ROW = { id: "call1", can_do: { sure: true, profileId: "me", name: "Jorge" } };

test("only Jorge, only on his own vouched phone", async () => {
  assert.equal(await takeComputer(fake().admin, { ...ROW, can_do: { ...ROW.can_do, sure: false } }, []), undefined);
  assert.equal(await takeComputer(fake({ email: "ryan@x" }).admin, ROW, []), undefined);
  assert.equal(await takeComputer(fake().admin, { ...ROW, can_do: null }, []), undefined);
  const c = await takeComputer(fake().admin, ROW, []); assert.ok(c); c.finish();
});
test("work goes to the computer, and nothing starts when it is off", async () => {
  const a = fake(), c = await takeComputer(a.admin, ROW, []);
  assert.match(await c.run({ work: "Make the Breen Gantt", yes: false }, 1), /working/); c.finish();
  assert.equal(a.added.length, 1); assert.equal(a.added[0].for_id, "me");
  const b = fake({ on: false }), d = await takeComputer(b.admin, ROW, []);
  assert.match(d.brief, /NOT connected/); assert.match(await d.run({ work: "Make the Breen Gantt", yes: false }, 1), /not connected/); assert.equal(b.added.length, 0); d.finish();
});
test("a yes counts only after he heard it and spoke again, one time", async () => {
  const w = { id: "w1", call_id: "call1", words: "Email Ann", status: "needs_yes", said: "Send Ann the email?", session: "s1", told_at: null, created_at: "" };
  const a = fake({ work: [w] }), c = await takeComputer(a.admin, ROW, []);
  assert.match(c.brief, /waiting for his yes/);
  assert.match(await c.run({ work: "", yes: true }, 1), /NOT YET/); assert.match(await c.run({ work: "", yes: true }, 1), /NOT YET/); assert.equal(a.added.length, 0);
  assert.match(await c.run({ work: "", yes: true }, 2), /working/); assert.equal(a.added[0].yes_to, "w1"); assert.equal(a.added[0].resume, "s1");
  assert.match(await c.run({ work: "", yes: true }, 3), /Nothing/); assert.equal(a.added.length, 1); c.finish();
});
test("with money allowed, the lines that say no to money are gone", () => {
  const talk = read("talk.ts"), t = /export const TALKER = `([\s\S]*?)`;/.exec(talk)?.[1] ?? talk, out = words.talkerFor(t);
  assert.notEqual(out, t); assert.doesNotMatch(out, /Do not talk about prices, pay, invoices/); assert.match(out, /Money on jobs is fine/); assert.match(out, /help with everything else too/); assert.match(out, /get done what they called about/);
});
