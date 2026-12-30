import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const m = { exports: {} };
new Function("module", "exports", "require", ts.transpileModule(readFileSync("src/lib/materials/photo-link.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(m, m.exports, require);
const { makePhotoToken, readPhotoToken } = m.exports;
const order = "e56baa73-a856-4505-aba5-2d3cc30aa3f5", person = "7a44f1ab-70db-4d9a-af26-dc2a37f89091", now = 1_798_640_000_000;

test("a link opens its own order for two days", () => {
  const t = makePhotoToken(order, person, "s", now);
  assert.deepEqual(readPhotoToken(t, "s", now + 47 * 3600_000), { orderId: order, actorId: person });
  assert.equal(readPhotoToken(t, "s", now + 49 * 3600_000), null);
});

test("a changed, foreign or empty link opens nothing", () => {
  const t = makePhotoToken(order, person, "s", now);
  assert.equal(readPhotoToken(t, "other", now), null);
  assert.equal(readPhotoToken((t[0] === "A" ? "B" : "A") + t.slice(1), "s", now), null);
  for (const bad of ["", "x", t + "A", t.slice(1)]) assert.equal(readPhotoToken(bad, "s", now), null);
  assert.equal(readPhotoToken(t, "", now), null);
});
