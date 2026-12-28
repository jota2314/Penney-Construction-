import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const ts = createRequire(import.meta.url)("typescript");
const m = { exports: {} };
new Function("module", "exports", ts.transpileModule(readFileSync("src/lib/materials/access.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(m, m.exports);
const { canUseTalkToOrder, isTalkToOrderPath, materialAlertUrl } = m.exports;

const at = (n) => `${n}@penneyconstructioninc.com`;

test("only the four testers have the new ordering pages", () => {
  for (const n of ["jbetancur", "rpenney", "spenney", "rdonnelly", "RDonnelly"]) assert.ok(canUseTalkToOrder(at(n)), n);
  for (const n of ["hclick", "manderson", "lrueda", "nsmith", "jtanner"]) assert.ok(!canUseTalkToOrder(at(n)), n);
  assert.ok(!canUseTalkToOrder(null));
});

test("the older order pages stay open to everyone", () => {
  assert.ok(isTalkToOrderPath("/warehouse/order"));
  assert.ok(isTalkToOrderPath("/warehouse/run"));
  for (const p of ["/warehouse", "/warehouse/orders", "/warehouse/orders/1", "/crew/materials"]) assert.ok(!isTalkToOrderPath(p), p);
});

test("an alert never opens a page the person cannot see", () => {
  assert.equal(materialAlertUrl("/warehouse/run", "7", at("rdonnelly")), "/warehouse/run");
  assert.equal(materialAlertUrl("/warehouse/order?see=orders", "7", at("manderson")), "/warehouse/orders/7");
  assert.equal(materialAlertUrl("/warehouse/orders/7", "7", at("manderson")), "/warehouse/orders/7");
});
