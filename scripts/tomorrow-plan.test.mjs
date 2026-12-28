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
const { needsAnswer, nextWorkday, stepDue, describeChanges, officeEmail, askEmail, askNotice, tidy } = load("src/lib/tomorrow/plan.ts");
const { tomorrowForCrew } = load("src/lib/tomorrow/crew.ts");
const { addDays, weekdayOf } = load("src/lib/sub-portal/et-day.ts");
const { holidaysBetween } = load("src/lib/board/holidays.ts");

const at = (h, m = 0) => h * 60 + m;
const done = (...s) => new Set(s);
const wayne = { kind: "employee", id: "w", name: "Wayne" };
const dylan = { kind: "employee", id: "d", name: "Dylan" };
const prop = (o = {}) => ({ status: "work", work: "Frame wall", people: [], why: "", ...o });
const line = (job, o = {}) => ({ job, pm: "Howie", status: "confirmed", proposal: prop(), before: [], final: { work: "Frame wall", people: [] }, ...o });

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
  assert.equal(stepDue(at(20), done()), null);
  assert.equal(stepDue(at(21, 45), done("ask")), "office");
  assert.equal(stepDue(at(22), done("ask")), null);
});

test("a person going from one job to another is one move", () => {
  assert.deepEqual(describeChanges([
    line("Rand", { before: [wayne], final: { work: "Paint", people: [] } }),
    line("Breen", { before: [dylan], final: { work: "Frame", people: [wayne, dylan] } }),
  ]), ["Wayne moves from Rand to Breen."]);
});

test("added, taken off, and nobody there all show; an unanswered job changes nothing", () => {
  assert.deepEqual(describeChanges([
    line("Breen", { before: [{ ...wayne, id: "s", name: "Steven" }], final: { work: "Frame", people: [{ ...wayne, id: "s", name: "Steven" }, wayne] } }),
    line("Rand", { status: "no_work", before: [dylan], final: null }),
    line("Haight", { status: "pending", before: [{ ...wayne, id: "x", name: "Steven" }], final: null }),
  ]), ["Wayne added to Breen.", "Dylan is off Rand."]);
});

test("the office email puts changes first and says what nobody confirmed", () => {
  const mail = officeEmail("Tuesday, Dec 29", [
    line("Breen", { final: { work: "Frame <north> wall.", people: [wayne] } }),
    line("Rand", { status: "pending", final: null, proposal: prop({ work: "Paint", people: [dylan] }) }),
    line("Haight", { status: "no_work", final: null }),
  ], "https://x/board/tomorrow");
  assert.equal(mail.subject, "Schedule for Tuesday, Dec 29");
  assert.ok(mail.body.indexOf("Changes") < mail.body.indexOf("<b>Set</b>"));
  assert.match(mail.body, /<b>Breen:<\/b> Frame &lt;north&gt; wall\. Wayne\./);
  assert.match(mail.body, /Still open<\/b>\n<b>Rand \(Howie\):<\/b> Paint\. Dylan\./);
  assert.match(mail.body, /Nobody there:<\/b> Haight/);
  assert.doesNotMatch(mail.body, /[—–]/);
});

test("what the EOD already answers is set, not asked, and is not listed twice", () => {
  const settled = prop({ settled: true, people: [wayne] });
  assert.equal(needsAnswer(settled), false);
  assert.equal(needsAnswer(prop()), true);
  assert.equal(needsAnswer(prop({ status: "unknown", settled: true })), true);
  const { body } = officeEmail("Tue", [line("Breen", { status: "pending", final: null, proposal: settled })], "u");
  assert.doesNotMatch(body, /Changes/);
  assert.match(body, /<b>Set<\/b>\n<b>Breen:<\/b> Frame wall\. Wayne\./);
  assert.doesNotMatch(body, /Still open/);
});

test("a job with nothing planned is listed, not chased", () => {
  const { body } = officeEmail("Tue", [line("Puleo", { status: "pending", final: null, proposal: prop({ status: "none", work: "" }) })], "u");
  assert.match(body, /Nothing planned:<\/b> Puleo/);
  assert.doesNotMatch(body, /Still open/);
});

test("no changes means no Changes heading", () => {
  assert.doesNotMatch(officeEmail("Tue", [line("Breen")], "u").body, /Changes/);
});

test("the alert fits the notice limits with many jobs and says how many are left", () => {
  const jobs = Array.from({ length: 12 }, (_, i) => ({ job: `Job number ${i}`, proposal: prop({ work: "x".repeat(100) }) }));
  const n = askNotice("Tuesday, Dec 29", jobs);
  assert.ok(n.body.length <= 500 && n.title.length <= 200);
  assert.match(n.body, /and \d+ more$/);
  assert.equal(askNotice("Tue", jobs.slice(0, 1)).title, "Tue: 1 job missing something");
  assert.match(askEmail("Howie", "Tue", jobs.slice(0, 1), "u").body, /^Hi Howie,/);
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
