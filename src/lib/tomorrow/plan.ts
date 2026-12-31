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
  /** Sure enough to approve: the crew and the client see it. False goes on the board for the office only. */
  settled?: boolean;
  /** One line on where it came from: "Dylan's EOD: north wall half framed". */
  why: string;
}
export interface FinalPlan {
  work: string;
  people: PlanPerson[];
}
export type CheckinStatus = "pending" | "confirmed" | "no_work";
export type Step = "ask" | "remind" | "office";

/** What a job looks like in the evening email. */
export interface JobLine {
  job: string;
  status: CheckinStatus;
  proposal: Proposal;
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
/** From here a failed plan has no retries left worth waiting for: somebody has to be told. */
export const LAST_TRY = 21 * 60 + 45;

/**
 * The one step to run now, or null. EODs land by about 6 PM, so: "ask" makes
 * the plan and writes the board from 6:15, "remind" goes over it again from
 * 7:30 with what came in since, and the office email goes from 8:00. A missed
 * or failed run is picked up by the next tick; nothing starts after 10 PM.
 */
export function stepDue(minute: number, done: ReadonlySet<Step>): Step | null {
  if (minute < ASK || minute >= LAST) return null;
  if (!done.has("ask")) return "ask";
  if (minute >= OFFICE) return done.has("office") ? null : "office";
  return minute >= REMIND && !done.has("remind") ? "remind" : null;
}

export const personKey = (p: { kind: PersonKind; id: string }) => `${p.kind}:${p.id}`;

/** People in `a` who are not in `b`. */
export function without(a: PlanPerson[], b: PlanPerson[]): PlanPerson[] {
  const have = new Set(b.map(personKey));
  return a.filter((p) => !have.has(personKey(p)));
}

export interface OfficeRow { projectId: string; name: string; people: PlanPerson[] }

/**
 * The agent's plan next to what the office already confirmed for that day.
 * plan: what the job's day is, office people included. add: what the agent
 * still has to write, null when the office has it covered.
 */
export function mergeWithOffice(projectId: string, next: Proposal, office: OfficeRow[]): {
  plan: FinalPlan | null; firm: boolean; add: { people: PlanPerson[] } | null;
} {
  const here = office.filter((r) => r.projectId === projectId);
  const herePeople = [...new Map(here.flatMap((r) => r.people).map((p) => [personKey(p), p])).values()];
  const elsewhere = new Set(office.filter((r) => r.projectId !== projectId)
    .flatMap((r) => r.people).filter((p) => p.kind === "employee").map(personKey));
  if (next.status !== "work") {
    return here.length ? { plan: { work: here[0].name, people: herePeople }, firm: true, add: null } : { plan: null, firm: false, add: null };
  }
  const free = next.people.filter((p) => !elsewhere.has(personKey(p)));
  const people = [...herePeople, ...without(free, herePeople)];
  const lostEveryone = next.people.length > 0 && !people.length;
  const work = next.work || here[0]?.name || "Work continues";
  const missing = without(free, herePeople);
  return {
    plan: { work, people },
    firm: !!next.settled && !lostEveryone,
    add: missing.length || !here.length ? { people: missing } : null,
  };
}

interface RowShape { name: string; firm: boolean; people: PlanPerson[] }
/** The board already says exactly this, so there is nothing to rewrite. */
export function sameRows(a: RowShape[], b: RowShape[]): boolean {
  const key = (rows: RowShape[]) => rows.map((r) => `${r.name}|${r.firm}|${r.people.map(personKey).sort().join(",")}`).sort().join("\n");
  return key(a) === key(b);
}

/** The homeowner reads this line, so a dollar amount never goes through. */
export const withoutMoney = (text: string) => text.replace(/\s*\(?\$\s?\d[\d,.]*k?\)?/gi, "").trim();

/** Only what this email adds: the quoted thread below it is already in the list as its own email. */
export function newWords(text: string): string {
  const cut = text.search(/^\s*(?:>.*|On .{5,200}\bwrote:|From: .+|_{10,}|-{2,}\s*(?:Original|Forwarded) message.*)$/im);
  const own = cut > 0 ? text.slice(0, cut) : text;
  return (own.trim() || text).replace(/<https?:[^>]*>/g, "").replace(/\n{2,}/g, "\n").trim();
}

export function planText(plan: { work: string; people: PlanPerson[] }): string {
  const who = plan.people.map((p) => p.name).join(", ");
  const work = plan.work.replace(/[.\s]+$/, "");
  return [work, who].filter(Boolean).join(". ") + (work || who ? "." : "");
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
const jobRow = (job: string, text: string) => `<b>${escapeHtml(job)}:</b> ${escapeHtml(text)}`;

/** The 8 PM office email: what is on the board, then what still hangs on somebody. Nothing to answer. */
export function officeEmail(dayLabel: string, lines: JobLine[], url: string): { subject: string; body: string } {
  const set = lines.filter((l) => l.status === "confirmed" && l.final);
  const maybe = lines.filter((l) => l.status === "pending" && l.proposal.status === "work");
  const unknown = lines.filter((l) => l.status === "pending" && l.proposal.status === "unknown");
  const off = lines.filter((l) => l.status === "no_work" || (l.status === "pending" && l.proposal.status === "none"));
  const block = (title: string, rows: string[]) => (rows.length ? `<b>${title}</b>\n${rows.join("\n")}` : "");
  const body = [
    block("On the schedule", set.map((l) => jobRow(l.job, planText(l.final!)))),
    block("Not confirmed, clients don't see these yet", maybe.map((l) => jobRow(l.job, `${planText(l.proposal)} ${l.proposal.why}`.trim()))),
    block("No plan found", unknown.map((l) => jobRow(l.job, l.proposal.why))),
    off.length ? `<b>Nobody there:</b> ${escapeHtml(off.map((l) => l.job).join(", "))}` : "",
    `<a href="${escapeHtml(url)}">See it in the app</a>`,
  ].filter(Boolean).join("\n\n");
  return { subject: `Schedule for ${dayLabel}`, body };
}
