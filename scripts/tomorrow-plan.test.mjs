import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
const require = createRequire(import.meta.url);
const ts = require("typescript");
const load = (path) => {
  const m = { exports: {} };
  new Function("module", "exports", ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)(m, m.exports);
  return m.exports;
};
const { nextWorkday, stepDue, officeEmail, tidy, mergeWithOffice, sameRows, newWords, withoutMoney } = load("src/lib/tomorrow/plan.ts");
const { tomorrowForCrew } = load("src/lib/tomorrow/crew.ts");
const { addDays, weekdayOf } = load("src/lib/sub-portal/et-day.ts");
const { holidaysBetween } = load("src/lib/board/holidays.ts");

const at = (h, m = 0) => h * 60 + m;
const done = (...s) => new Set(s);
const wayne = { kind: "employee", id: "w", name: "Wayne" };
const dylan = { kind: "employee", id: "d", name: "Dylan" };
const prop = (o = {}) => ({ status: "work", work: "Frame wall", people: [], why: "", ...o });
const line = (job, o = {}) => ({ job, status: "confirmed", proposal: prop(), final: { work: "Frame wall", people: [] }, ...o });

test("the next work day skips weekends and days Penney is closed", () => {
  const next = (d) => nextWorkday(d, addDays, weekdayOf, (x) => !!holidaysBetween(x, x).get(x)?.closed);
  assert.equal(next("2026-12-28"), "2026-12-29");
  assert.equal(next("2026-12-31"), "2027-01-04"); // New Year's Day, then the weekend
  assert.equal(next("2027-01-08"), "2027-01-11");
  assert.equal(next("2027-01-09"), "2027-01-11");
});

test("nothing runs before 6:15 PM, and each step runs once in order", () => {
  assert.equal(stepDue(at(17), done()), null);
  assert.equal(stepDue(at(18), done()), null);
  assert.equal(stepDue(at(18, 15), done()), "ask");
  assert.equal(stepDue(at(18, 30), done("ask")), null);
  assert.equal(stepDue(at(19, 30), done("ask")), "remind");
  assert.equal(stepDue(at(19, 45), done("ask", "remind")), null);
  assert.equal(stepDue(at(20), done("ask", "remind")), "office");
  assert.equal(stepDue(at(20, 15), done("ask", "remind", "office")), null);
});

test("a missed ask is caught up, a missed office email retries, and nothing goes out late at night", () => {
  assert.equal(stepDue(at(19, 45), done()), "ask");
  assert.equal(stepDue(at(20), done()), "ask");
  assert.equal(stepDue(at(20, 15), done("ask")), "office");
  assert.equal(stepDue(at(22), done()), null);
  assert.equal(stepDue(at(21, 45), done("ask")), "office");
  assert.equal(stepDue(at(22), done("ask")), null);
});

test("the office email lists the schedule first, then what hangs on somebody", () => {
  const mail = officeEmail("Tuesday, Dec 29", [
    line("Breen", { final: { work: "Frame <north> wall.", people: [wayne] } }),
    line("Rand", { status: "pending", final: null, proposal: prop({ work: "Paint", people: [dylan], why: "Painter has not said yes." }) }),
    line("Harmon", { status: "pending", final: null, proposal: prop({ status: "unknown", work: "", why: "No word on footings." }) }),
    line("Haight", { status: "no_work", final: null }),
  ], "https://x/board/tomorrow");
  assert.equal(mail.subject, "Schedule for Tuesday, Dec 29");
  assert.match(mail.body, /^<b>On the schedule<\/b>\n<b>Breen:<\/b> Frame &lt;north&gt; wall\. Wayne\./);
  assert.match(mail.body, /don't see these yet<\/b>\n<b>Rand:<\/b> Paint\. Dylan\. Painter has not said yes\./);
  assert.match(mail.body, /No plan found<\/b>\n<b>Harmon:<\/b> No word on footings\./);
  assert.match(mail.body, /Nobody there:<\/b> Haight/);
  assert.doesNotMatch(mail.body, /[—–]/);
});

const firm = (o) => prop({ settled: true, ...o });
test("a settled plan is approved and an unsettled one is not", () => {
  assert.deepEqual(mergeWithOffice("a", firm({ people: [wayne] }), []), { plan: { work: "Frame wall", people: [wayne] }, firm: true, add: { people: [wayne] } });
  assert.equal(mergeWithOffice("a", prop({ people: [wayne] }), []).firm, false);
  assert.deepEqual(mergeWithOffice("a", firm({ work: "Inspection" }), []).add, { people: [] });
});

test("somebody the office sent elsewhere is not sent here too", () => {
  const office = [{ projectId: "b", name: "Paint", people: [wayne] }];
  assert.deepEqual(mergeWithOffice("a", firm({ people: [wayne, dylan] }), office).plan.people, [dylan]);
  assert.equal(mergeWithOffice("a", firm({ people: [wayne] }), office).firm, false);
  const sub = { kind: "sub", id: "s", name: "Electric" };
  assert.deepEqual(mergeWithOffice("a", firm({ people: [sub] }), [{ projectId: "b", name: "x", people: [sub] }]).plan.people, [sub]);
});

test("what the office put on the job stays, and nobody is added twice", () => {
  const office = [{ projectId: "a", name: "Trim", people: [wayne] }];
  assert.equal(mergeWithOffice("a", firm({ people: [wayne] }), office).add, null);
  assert.deepEqual(mergeWithOffice("a", firm({ people: [dylan] }), office), { plan: { work: "Frame wall", people: [wayne, dylan] }, firm: true, add: { people: [dylan] } });
  assert.deepEqual(mergeWithOffice("a", prop({ status: "none", work: "" }), office).plan, { work: "Trim", people: [wayne] });
  assert.equal(mergeWithOffice("a", prop({ status: "none", work: "" }), []).plan, null);
});

test("the same plan again rewrites nothing", () => {
  const row = (o = {}) => ({ name: "Frame", firm: true, people: [wayne], ...o });
  assert.equal(sameRows([row(), row({ people: [dylan] })], [row({ people: [dylan] }), row()]), true);
  assert.equal(sameRows([row()], [row({ firm: false })]), false);
  assert.equal(sameRows([row()], []), false);
});

test("an email is read without the thread quoted under it, and money never reaches the client line", () => {
  assert.equal(newWords("There tomorrow.\n\nOn Dec 30, 2026, at 4:38 PM, Howie <h@x.com> wrote:\nWhen?"), "There tomorrow.");
  assert.equal(newWords("Yes\nFrom: John <j@x.com>\nSent: today"), "Yes");
  assert.equal(newWords("Finished tomorrow."), "Finished tomorrow.");
  assert.equal(withoutMoney("Install door ($1,250.00) and trim"), "Install door and trim");
});

test("tidy drops dashes and cuts long text on a word", () => {
  assert.equal(tidy("Tile done — grout\n next", 50), "Tile done, grout next");
  const cut = tidy("word ".repeat(60), 120);
  assert.ok(cut.length <= 120 && cut.endsWith("word…"));
});

test("the crew card shows a job once, and the day's own row wins over a long step", () => {
  const long = { project_id: "a", start_date: "2026-12-28", end_date: "2026-12-31", name: "Week" };
  const one = { project_id: "a", start_date: "2026-12-29", end_date: "2026-12-29", name: "Frame" };
  assert.deepEqual(tomorrowForCrew([long, one]).map((p) => p.name), ["Frame"]);
});
