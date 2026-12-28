import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
const require = createRequire(import.meta.url);
const ts = require("typescript");
const cache = new Map();
const load = (path) => {
  if (cache.has(path)) return cache.get(path);
  const m = { exports: {} };
  const code = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function("module", "exports", "require", code)(m, m.exports, (p) => load(`src/lib/materials/${p.replace("./", "")}.ts`));
  cache.set(path, m.exports);
  return m.exports;
};
const { buildStops, planRoute, isForToday, driveMinutes } = load("src/lib/materials/route.ts");
const { SHOP, STORES } = load("src/lib/materials/stores.ts");
const { trackOrder } = load("src/lib/materials/track.ts");

let n = 0;
const line = (store, extra = {}) => ({ id: `l${n++}`, orderId: "", name: "Thing", note: null, qty: 1, unit: "each", kind: "other", source: store ? "store" : "shop", store, bin: null, imageUrl: null, status: null, ...extra });
const order = (id, place, lines, extra = {}) => ({ id, number: id, projectId: id, job: id, address: id, place, requestedBy: "A", neededBy: null, urgent: false, dropOff: null, said: null, status: "approved", outAt: null, lines, ...extra });
const beverly = { lat: 42.55, lng: -70.88 };
const lynn = { lat: 42.466, lng: -70.949 };
const rockport = { lat: 42.655, lng: -70.62 };
const keys = (r) => r.map((s) => s.key);

test("every pickup comes before the job that needs it", () => {
  const plan = planRoute(buildStops([order("bev", beverly, [line(null), line("Building Center of Essex")]), order("lynn", lynn, [line("Home Depot")])]));
  const at = (k) => keys(plan).indexOf(k);
  assert.ok(at("shop") < at("job:bev"));
  assert.ok(at("store:Building Center of Essex") < at("job:bev"));
  assert.ok(at("store:Home Depot") < at("job:lynn"));
  assert.ok(plan.every((s) => !s.tooEarly));
});
test("one stop per store and per job, however many orders", () => {
  const stops = buildStops([order("a", beverly, [line("Home Depot")]), order("b", beverly, [line("Home Depot")], { projectId: "a" })]);
  assert.deepEqual(stops.map((s) => s.key).sort(), ["job:a", "store:Home Depot"]);
  assert.equal(stops.find((s) => s.kind === "job").orders.length, 2);
});
test("a finished pickup drops off the route and no longer holds the job", () => {
  const plan = planRoute(buildStops([order("a", beverly, [line(null, { status: "loaded" }), line("Home Depot", { status: "short" })])]));
  assert.deepEqual(keys(plan), ["job:a"]);
});
test("picks the Home Depot closest to where he is going", () => {
  const plan = planRoute(buildStops([order("a", { lat: 42.52, lng: -71.1 }, [line("Home Depot")])]), { from: { lat: 42.52, lng: -71.08 } });
  assert.match(plan[0].address, /Reading/);
  const chosen = planRoute(buildStops([order("a", beverly, [line("Home Depot")])]), { branches: { "store:Home Depot": "564 Broadway, Saugus, MA" } });
  assert.match(chosen[0].address, /Saugus/);
});
test("urgent goes first when nothing holds it back", () => {
  const near = order("near", { lat: 42.526, lng: -70.93 }, []);
  const plan = planRoute(buildStops([order("a", rockport, []), near, order("u", beverly, [], { urgent: true })]));
  assert.ok(keys(plan).indexOf("job:u") < keys(plan).indexOf("job:a"));
});
test("matches trying every allowed order", () => {
  const spots = [beverly, lynn, rockport, { lat: 42.6, lng: -70.95 }, { lat: 42.5, lng: -71.05 }];
  const plan = planRoute(buildStops(spots.map((p, i) => order(`o${i}`, p, []))));
  const cost = (list) => list.reduce(([at, t], p) => [p, t + driveMinutes(at, p)], [SHOP, 0])[1];
  const all = (xs) => (xs.length ? xs.flatMap((x, i) => all(xs.toSpliced(i, 1)).map((r) => [x, ...r])) : [[]]);
  assert.equal(cost(plan.map((s) => s.place)), Math.min(...all(spots).map(cost)));
});
test("a place we cannot map: store first, job last, and no made-up times", () => {
  const plan = planRoute(buildStops([order("a", null, [line("ABC Supply")]), order("b", lynn, [])]));
  assert.deepEqual(keys(plan), ["store:ABC Supply", "job:b", "job:a"]);
  assert.ok(plan.every((s) => s.arrive === null));
});
test("his own order wins, with a warning when a pickup is late", () => {
  const plan = planRoute(buildStops([order("a", beverly, [line("Home Depot")])]), { manual: ["job:a", "store:Home Depot"] });
  assert.deepEqual(keys(plan), ["job:a", "store:Home Depot"]);
  assert.equal(plan[0].tooEarly, true);
});
test("a heavy day still finishes fast and obeys pickups", () => {
  const orders = Array.from({ length: 14 }, (_, i) => order(`j${i}`, { lat: 42.45 + i * 0.015, lng: -71 + (i % 5) * 0.07 }, [line(STORES[i % 8].name), line(null)]));
  const t = Date.now();
  const plan = planRoute(buildStops(orders));
  assert.ok(Date.now() - t < 1500);
  assert.ok(plan.filter((s) => s.kind === "job").every((s) => !s.tooEarly));
  const eleven = buildStops(orders.slice(0, 10).map((o) => ({ ...o, lines: [line(null)] })));
  const t2 = Date.now(); planRoute(eleven); assert.ok(Date.now() - t2 < 1500);
});
test("later orders stay off today's route", () => {
  assert.equal(isForToday(order("a", null, [], { neededBy: "2027-01-05" }), "2026-12-29"), false);
  assert.equal(isForToday(order("a", null, [], { neededBy: "2026-12-29" }), "2026-12-29"), true);
  assert.equal(isForToday(order("a", null, [], { neededBy: "2027-01-05", urgent: true }), "2026-12-29"), true);
});
test("tracking says where it is in plain words", () => {
  const now = new Date("2026-12-28T15:00:00Z");
  const base = { id: "1", number: "MO", job: "J", requestedBy: "A", mine: true, approver: "Milton", canApprove: false, neededBy: null, urgent: false, dropOff: "Garage", createdAt: "", outAt: null, etaAt: null, deliveredAt: null, reason: null, lines: [line(null, { status: "loaded" }), line("Home Depot")] };
  assert.equal(trackOrder({ ...base, status: "pending" }, now).headline, "Waiting for Milton");
  assert.equal(trackOrder({ ...base, status: "approved" }, now).headline, "1 of 2 on the truck");
  assert.match(trackOrder({ ...base, status: "ready", outAt: "x", etaAt: "2026-12-28T15:40:00Z" }, now).headline, /On the way, about 10:40/);
  assert.equal(trackOrder({ ...base, status: "ready", outAt: "x", etaAt: "2026-12-27T15:40:00Z" }, now).headline, "On the way");
  const done = trackOrder({ ...base, status: "delivered", deliveredAt: "2026-12-28T14:00:00Z", lines: [line(null, { status: "short", name: "Tape" })] }, now);
  assert.equal(done.headline, "Delivered, not all of it");
  assert.match(done.detail, /Today at 9:00.*Garage.*Could not get: Tape/);
  assert.equal(trackOrder({ ...base, status: "rejected", reason: "Wrong size" }, now).stopped, true);
});
