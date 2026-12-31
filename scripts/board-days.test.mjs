import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
const require = createRequire(import.meta.url);
const ts = require("typescript");
function load(file) {
  const m = { exports: {} };
  const js = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function("module", "exports", "require", js)(m, m.exports, (n) =>
    load((n.startsWith("@/") ? path.resolve("src", n.slice(2)) : path.resolve(path.dirname(file), n)) + ".ts"));
  return m.exports;
}
const { plainTask, dayChips, jobLabels } = load("src/lib/board/day-chips.ts");
const { isDayRow } = load("src/lib/board/day-row.ts");
const { nobodyPhases } = load("src/lib/schedule/subs-needed-rule.ts");
const names = new Set(["wayne", "john", "dave", "steven", "angel", "dylan", "jonathan", "marcio", "weslei"]);
const say = (n) => plainTask(n, "Breen Addition", names);

test("plan notes read as plain work, or as nothing", () => {
  for (const n of ["Week of 12/28 plan (Ryan whiteboard)", "Wayne + John D., Mon to Fri", "Dave + Steven, Mon + Tue (TBD)", "Angel, Wed + Thu", "Jonathan + Steven, half day Wed", "Breen Addition"]) assert.equal(say(n), "", n);
  assert.equal(say("Demo: Dylan, Angel + Jonathan, Mon + Tue"), "Demo");
  assert.equal(say("Tile: Marcio"), "Tile");
  assert.equal(say("Tile demo: Marcio's guy"), "Tile demo");
  assert.equal(say("Weslei painting, Mon or Tue"), "Weslei painting");
  assert.equal(say("Jonathan + Steven, Thu + Fri (waiting on beam)"), "Waiting on beam");
});
test("real work keeps every word", () => {
  for (const n of ["Finish plumbing: console, toilet, valve trim, washer", "Finish electrical at 7:30 AM, then stain and seal the stair treads", "HVAC units in: get the heat on (DL Services)", "Blueboard & Plaster", "Morning: hang the mirror, hooks, towel bar"]) assert.equal(say(n), n);
});

const cell = (o = {}) => ({ phaseId: "a", projectId: "breen", projectName: "Breen Addition", name: "Framing", color: "#123456", confirmed: false, source: "board", ...o });
const future = { isPast: false, isToday: false }, today = { isPast: false, isToday: true }, past = { isPast: true, isToday: false };
const emp = { kind: "employee" };
const work = (o = {}) => ({ projectId: "breen", projectName: "Breen Addition", task: "Framing", clockedIn: false, differsFromPlan: false, ...o });

test("the same job shows once, confirmed if either one is", () => {
  const c = dayChips([cell({ name: "Dave + Steven, Mon + Tue (TBD)" }), cell({ phaseId: "b", confirmed: true, name: "Demo" })], [], future, emp, names);
  assert.equal(c.length, 1); assert.equal(c[0].state, "confirmed"); assert.equal(c[0].task, "Demo"); assert.equal(c[0].members.length, 2);
});
test("two different jobs stay two", () => assert.equal(dayChips([cell(), cell({ phaseId: "b", projectId: "rand" })], [], future, emp, names).length, 2));
test("the box you can move wins over the job's own step", () => {
  const c = dayChips([cell({ source: "schedule", confirmed: true }), cell({ phaseId: "b" })], [], future, emp, names);
  assert.equal(c[0].cell.phaseId, "b"); assert.equal(c[0].state, "confirmed");
});
test("a past day shows where they really were", () => {
  const c = dayChips([cell()], [work({ projectId: "rand", projectName: "Rand" })], past, emp, names);
  assert.deepEqual(c.map((x) => [x.projectName, x.state, x.offPlan]), [["Rand", "worked", true]]);
  assert.equal(dayChips([cell()], [work()], past, emp, names)[0].state, "worked");
  assert.equal(dayChips([cell()], [], past, emp, names)[0].state, "missed");
});
test("today keeps the plan and adds where they are now", () => {
  const c = dayChips([cell({ confirmed: true })], [work({ projectId: "rand", projectName: "Rand", clockedIn: true })], today, emp, names);
  assert.deepEqual(c.map((x) => x.state), ["here", "confirmed"]);
});

test("day plans can move; steps, inspections and started work can't", () => {
  const row = (o) => isDayRow({ event_type: "phase", phase_scope: "daily", status: "not_started", name: "Framing", ...o });
  assert.equal(row({}), true); assert.equal(row({ event_type: "crew", status: "in_progress" }), true);
  assert.equal(row({ phase_scope: "master" }), false); assert.equal(row({ phase_scope: null }), false);
  assert.equal(row({ status: "in_progress" }), false); assert.equal(row({ name: "Final building inspection, 9:30 AM" }), false);
  assert.equal(row({ event_type: "work" }), false);
});

const ph = (id, name, o = {}) => ({ id, project_id: "p", name, start_date: "2027-01-04", end_date: "2027-01-07", status: "not_started", event_type: "phase", phase_scope: "master", is_confirmed: false, planned_start_date: "2027-01-04", estimate_line_item_id: null, assigned_employee_ids: [], assigned_sub_ids: [], master_phase_id: null, ...o });
test("only real uncovered work needs somebody", () => {
  const rows = [ph("1", "Week of 12/28 plan (Ryan whiteboard)", { phase_scope: "daily" }), ph("2", "On hold — resumes after New Year"), ph("3", "Follow up: Grand Banks order"), ph("4", "Final building inspection, 9:30 AM"), ph("5", "Painting"), ph("6", "Protection and demolition: kitchen"), ph("7", "Demo", { phase_scope: "daily", assigned_employee_ids: ["x"] })];
  assert.deepEqual(nobodyPhases(rows).map((r) => r.id), ["5"]);
  assert.deepEqual(nobodyPhases([ph("6", "Demolition"), ph("7", "Demo", { project_id: "other", phase_scope: "daily", assigned_employee_ids: ["x"] })]).map((r) => r.id), ["6"]);
});

test("jobs go by the name people say, unless two share it", () => {
  const l = [...jobLabels(["Breen Addition", "Rand Kitchen & Bath — 7 Harbor", "O'Mealia Renovation", "Main Wall Removal & Windows — 3 Oak", "Harmon House Windows — 4 K", "Harmon Mudroom & Garage Addition", "Dougherty Bathrooms - 19 Bay", "Shop"].map((name) => ({ id: name, name }))).values()];
  assert.deepEqual(l, ["Breen", "Rand", "O'Mealia", "Main Wall Removal & Windows", "Harmon House Windows", "Harmon Mudroom & Garage Addition", "Dougherty", "Shop"]);
});
