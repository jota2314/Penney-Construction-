// Loads the two plain files of the phone agent. Nothing here can reach the database or the network.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const ts = createRequire(import.meta.url)("typescript");
export function loadCalls() {
  const one = (f, req) => { const m = { exports: {} }; new Function("module", "exports", "require", ts.transpileModule(readFileSync(new URL(`../src/lib/calls/${f}.ts`, import.meta.url), "utf8"), { compilerOptions: { module: 1, target: 9 } }).outputText)(m, m.exports, req); return m.exports; };
  const talk = one("talk", () => { throw new Error("talk.ts must stay on its own"); });
  return { ...talk, ...one("desk-words", () => { throw new Error("desk-words.ts must stay on its own"); }), ...one("computer-words", () => { throw new Error("computer-words.ts must stay on its own"); }), ...one("sub-call-words", () => { throw new Error("sub-call-words.ts must stay on its own"); }), ...one("main-words", () => talk), ...one("line", () => talk) };
}
