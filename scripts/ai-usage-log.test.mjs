// Every Claude run is in the usage log, test runs marked. No network, no database. node --test scripts/ai-usage-log.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
const ts = createRequire(import.meta.url)("typescript");

const js = ts.transpileModule(readFileSync(new URL("../src/lib/ai/claude.ts", import.meta.url), "utf8"), { compilerOptions: { module: "CommonJS", target: "ES2022", esModuleInterop: true } }).outputText;
const mod = { exports: {} };
new Function("module", "exports", "require", js)(mod, mod.exports, () => ({ default: class {}, createClient: async () => { throw new Error("no cookies"); } }));
const { logAiUsage } = mod.exports;

async function log(env, o = {}, errors = []) {
  const was = { NODE_ENV: process.env.NODE_ENV, VERCEL_ENV: process.env.VERCEL_ENV }, rows = [];
  for (const k of Object.keys(was)) if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k];
  const supabase = { from: () => ({ insert: async (r) => { rows.push(r); return { error: errors.shift() ?? null }; } }) };
  try { await logAiUsage({ endpoint: "robot", model: "claude-opus-5-6", inputTokens: 1_000_000, outputTokens: 0, supabase, ...o }); }
  finally { for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  return rows;
}
const LIVE = { NODE_ENV: "production", VERCEL_ENV: "production" };

test("the live app logs as itself, anything else as a test, with the cost", async () => {
  assert.equal((await log(LIVE))[0].endpoint, "robot");
  assert.equal((await log({ NODE_ENV: "production" }))[0].endpoint, "robot");
  for (const [env, o] of [[{ NODE_ENV: "development" }], [{}], [{ NODE_ENV: "production", VERCEL_ENV: "preview" }], [LIVE, { test: true }]]) {
    const [r] = await log(env, o); assert.equal(r.endpoint, "test:robot"); assert.equal(r.cost_cents, 40_000);
  }
});
test("a made-up test user does not lose the entry", async () => {
  const rows = await log({ NODE_ENV: "development" }, { userId: "00000000-0000-4000-8000-000000000000" }, [{ code: "23503", message: "no such user" }]);
  assert.equal(rows.length, 2); assert.equal(rows[1].user_id, null); assert.equal(rows[1].endpoint, "test:robot");
});

test("no Claude call in the app goes unlogged", () => {
  const src = new URL("../src/", import.meta.url), missing = [];
  for (const f of readdirSync(src, { recursive: true }).map(String).filter((x) => /\.tsx?$/.test(x))) {
    const code = readFileSync(new URL(f.replaceAll("\\", "/").split("/").map(encodeURIComponent).join("/"), src), "utf8");
    if (/\bmessages\s*\.(create|stream|parse|toolRunner)\(/.test(code) && !/\b(logAiUsage|logReply)\(/.test(code)) missing.push(f);
  }
  assert.deepEqual(missing, []);
});
