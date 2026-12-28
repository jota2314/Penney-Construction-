/**
 * Tomorrow's schedule: the plain rules, no database and no imports, so the
 * tests can run them directly.
 */

export type PersonKind = "employee" | "sub";
export interface PlanPerson {
  kind: PersonKind;
  id: string;
  name: string;
}
export interface Proposal {
  /** work = somebody or something is on for the day; none = nobody there; unknown = nothing to go on. */
  status: "work" | "none" | "unknown";
  work: string;
  people: PlanPerson[];
  /** One line on where it came from: "Dylan's EOD: north wall half framed". */
  why: string;
}
/** A job with nothing planned is listed, not asked about. */
export const needsAnswer = (p: Proposal) => p.status !== "none";

export interface FinalPlan {
  work: string;
  people: PlanPerson[];
}
export type CheckinStatus = "pending" | "confirmed" | "no_work";
export type Step = "ask" | "remind" | "office";

/** What a job looks like in the evening email. */
export interface JobLine {
  job: string;
  pm: string;
  status: CheckinStatus;
  proposal: Proposal;
  before: PlanPerson[];
  final: FinalPlan | null;
}

export const WORK_MAX = 120;
export const WHY_MAX = 200;

/** One line, no em or en dashes (Jorge: none in emails), cut on a word. */
export function tidy(text: string, max: number): string {
  const line = text.replace(/\s*[—–]\s*/g, ", ").replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 25)).trimEnd()}…`;
}

/** The next day Penney works after `day`: skips weekends and closed holidays. */
export function nextWorkday(
  day: string,
  add: (day: string, n: number) => string,
  weekday: (day: string) => number,
  isClosed: (day: string) => boolean,
): string {
  let d = add(day, 1);
  while (weekday(d) === 0 || weekday(d) === 6 || isClosed(d)) d = add(d, 1);
  return d;
}

const ASK = 18 * 60 + 15;
const REMIND = 19 * 60 + 30;
const OFFICE = 20 * 60;
const LAST = 22 * 60;

/**
 * The one step to run now, or null. EODs land by about 6 PM, so: ask from 6:15,
 * one reminder from 7:30, the office email from 8:00. A missed or failed run is
 * picked up by the next tick; nothing starts after 10 PM.
 */
export function stepDue(minute: number, done: ReadonlySet<Step>): Step | null {
  if (minute >= OFFICE && minute < LAST) return done.has("ask") && !done.has("office") ? "office" : null;
  if (minute >= ASK && minute < OFFICE && !done.has("ask")) return "ask";
  if (minute >= REMIND && minute < OFFICE && !done.has("remind")) return "remind";
  return null;
}

export const personKey = (p: { kind: PersonKind; id: string }) => `${p.kind}:${p.id}`;

/** People in `a` who are not in `b`. */
export function without(a: PlanPerson[], b: PlanPerson[]): PlanPerson[] {
  const have = new Set(b.map(personKey));
  return a.filter((p) => !have.has(personKey(p)));
}

/**
 * What the confirmed plans changed from what the board had. Somebody taken off
 * one job and put on another reads as one move. Pending jobs change nothing.
 */
export function describeChanges(lines: JobLine[]): string[] {
  const off = new Map<string, string>();
  const on: { person: PlanPerson; job: string }[] = [];
  const out: string[] = [];
  for (const l of lines) {
    if (l.status === "pending") continue;
    const after = l.status === "confirmed" ? (l.final?.people ?? []) : [];
    for (const p of without(l.before, after)) off.set(personKey(p), l.job);
    for (const person of without(after, l.before)) on.push({ person, job: l.job });
  }
  for (const { person, job } of on) {
    const from = off.get(personKey(person));
    off.delete(personKey(person));
    out.push(from ? `${person.name} moves from ${from} to ${job}.` : `${person.name} added to ${job}.`);
  }
  for (const l of lines) {
    if (l.status === "pending") continue;
    for (const p of l.before) {
      if (off.get(personKey(p)) === l.job) out.push(`${p.name} is off ${l.job}.`);
    }
  }
  return out;
}

export function planText(plan: { work: string; people: PlanPerson[] }): string {
  const who = plan.people.map((p) => p.name).join(", ");
  const work = plan.work.replace(/[.\s]+$/, "");
  return [work, who].filter(Boolean).join(". ") + (work || who ? "." : "");
}

function proposalText(p: Proposal): string {
  if (p.status === "none") return "Nobody scheduled.";
  return planText(p) || "No plan yet.";
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
const jobRow = (job: string, text: string) => `<b>${escapeHtml(job)}:</b> ${escapeHtml(text)}`;

/** The 8 PM office email. Changes first, then every job, then what nobody confirmed. */
export function officeEmail(dayLabel: string, lines: JobLine[], url: string): { subject: string; body: string } {
  const changes = describeChanges(lines);
  const set = lines.filter((l) => l.status === "confirmed" && l.final);
  const off = lines.filter((l) => l.status === "no_work");
  const open = lines.filter((l) => l.status === "pending" && needsAnswer(l.proposal));
  const quiet = lines.filter((l) => l.status === "pending" && !needsAnswer(l.proposal));
  const block = (title: string, rows: string[]) => (rows.length ? `<b>${title}</b>\n${rows.join("\n")}` : "");
  const body = [
    block("Changes", changes.map(escapeHtml)),
    block("Set", set.map((l) => jobRow(l.job, planText(l.final!)))),
    off.length ? `<b>Nobody there:</b> ${escapeHtml(off.map((l) => l.job).join(", "))}` : "",
    block("Not confirmed by PM", open.map((l) => jobRow(`${l.job} (${l.pm})`, proposalText(l.proposal)))),
    quiet.length ? `<b>Nothing planned:</b> ${escapeHtml(quiet.map((l) => l.job).join(", "))}` : "",
    `<a href="${escapeHtml(url)}">Open it in the app</a>`,
  ].filter(Boolean).join("\n\n");
  return { subject: `Schedule for ${dayLabel}`, body };
}

/** The question to a PM who has no phone alerts on. */
export function askEmail(
  firstName: string, dayLabel: string, jobs: { job: string; proposal: Proposal }[], url: string,
): { subject: string; body: string } {
  return {
    subject: `What's happening ${dayLabel}?`,
    body: [
      `Hi ${escapeHtml(firstName)},`,
      `Is this right for ${escapeHtml(dayLabel)}?`,
      jobs.map((j) => jobRow(j.job, proposalText(j.proposal))).join("\n"),
      `<a href="${escapeHtml(url)}">Say yes or change it</a>`,
    ].join("\n\n"),
  };
}

/** The phone alert: "Breen: frame north wall. Wayne, Dylan." one job per line. */
export function askNotice(dayLabel: string, jobs: { job: string; proposal: Proposal }[], reminder: boolean) {
  const count = `${jobs.length} job${jobs.length === 1 ? "" : "s"}`;
  return {
    title: reminder ? `Still need ${count} for ${dayLabel}` : `What's happening ${dayLabel}? ${count} to confirm`,
    body: tidyLines(jobs.map((j) => `${j.job}: ${proposalText(j.proposal)}`), 480),
  };
}

function tidyLines(lines: string[], max: number): string {
  const out: string[] = [];
  let used = 0;
  for (const [i, line] of lines.entries()) {
    const more = lines.length - i;
    if (used + line.length + 1 > max - 15) {
      out.push(`and ${more} more`);
      break;
    }
    out.push(line);
    used += line.length + 1;
  }
  return out.join("\n");
}
