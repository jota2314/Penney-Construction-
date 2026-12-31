import "server-only";
import { projectColor } from "@/lib/board/crew-colors";
import { holidaysBetween } from "@/lib/board/holidays";
import { sendEmailWithAccessToken } from "@/lib/google/gmail";
import { getServerGmailAccessToken } from "@/lib/notifications/tagged-mentions";
import { isNotificationTestMode, testModeSubject } from "@/lib/notifications/test-mode";
import { addDays, etParts, todayET, weekdayOf } from "@/lib/sub-portal/et-day";
import { shortJobName } from "@/lib/subs/sub-digest";
import type { createAdminClient } from "@/lib/supabase/admin";
import { writeBoard } from "./board";
import {
  escapeHtml, LAST_TRY, nextWorkday, officeEmail, stepDue,
  type CheckinStatus, type FinalPlan, type JobLine, type PlanPerson, type Proposal, type Step,
} from "./plan";
import { buildProposals } from "./propose";
import { schedulePdf } from "./schedule-pdf";

type Admin = ReturnType<typeof createAdminClient>;
export type TomorrowMode = "off" | "jorge" | "team";

const APP_URL = process.env.APP_BASE_URL ?? "https://www.penneyconstruction.build";
export const TOMORROW_PATH = "/board/tomorrow";
const JORGE_EMAIL = "jbetancur@penneyconstructioninc.com";
/** The evening schedule goes to Jorge, Ryan and Luis. */
const OFFICE_EMAILS = [JORGE_EMAIL, "rpenney@penneyconstructioninc.com", "lrueda@penneyconstructioninc.com"];

/** Off unless the setting says otherwise. The app-wide test switch forces Jorge only. */
export async function tomorrowMode(admin: Admin): Promise<TomorrowMode> {
  const { data, error } = await admin.from("app_settings").select("value").eq("key", "tomorrow_schedule_mode").maybeSingle();
  if (error) throw new Error(error.message);
  const value = data?.value?.trim().toLowerCase();
  if (value !== "jorge" && value !== "team") return "off";
  return (await isNotificationTestMode(admin)) ? "jorge" : value;
}

const isClosed = (day: string) => !!holidaysBetween(day, day).get(day)?.closed;
export const workDateAfter = (day: string) => nextWorkday(day, addDays, weekdayOf, isClosed);

export function dayLabel(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
}

export interface CheckinRow {
  id: string;
  project_id: string;
  work_date: string;
  pm_profile_id: string | null;
  proposal: Proposal;
  before_people: PlanPerson[];
  status: CheckinStatus;
  final_plan: FinalPlan | null;
  answered_at: string | null;
  /** Set when a person changed the plan. Null means it is the agent's. */
  answered_by: string | null;
  board_phase_id: string | null;
  board_phase_ids: string[];
  projects: { name: string; assigned_pm: string | null; address: string | null; city: string | null } | null;
}
export const CHECKIN_COLUMNS =
  "id, project_id, work_date, pm_profile_id, proposal, before_people, status, final_plan, answered_at, answered_by, board_phase_id, board_phase_ids, projects(name, assigned_pm, address, city)";

export async function loadCheckins(admin: Admin, workDate: string): Promise<CheckinRow[]> {
  const { data, error } = await admin.from("schedule_checkins").select(CHECKIN_COLUMNS).eq("work_date", workDate);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as CheckinRow[]).sort((a, b) =>
    (a.projects?.name ?? "").localeCompare(b.projects?.name ?? ""));
}

interface Person { id: string; email: string | null; full_name: string | null }

async function people(admin: Admin): Promise<{ byId: Map<string, Person>; jorge: Person }> {
  const { data, error } = await admin.from("profiles").select("id, email, full_name");
  if (error) throw new Error(error.message);
  const all = (data ?? []) as Person[];
  const jorge = all.find((p) => p.email?.toLowerCase() === JORGE_EMAIL);
  if (!jorge) throw new Error("Jorge's profile was not found");
  return { byId: new Map(all.map((p) => [p.id, p])), jorge };
}

/** Local runs share the live database, so only production ever sends. */
const canSend = () => process.env.NODE_ENV === "production";

async function sendEmail(admin: Admin, senderId: string, to: string[], mail: { subject: string; body: string }, workDate?: string) {
  if (!canSend()) return false;
  const token = await getServerGmailAccessToken(admin, senderId);
  if (!token) throw new Error("No connected Gmail account");
  const test = await isNotificationTestMode(admin);
  await sendEmailWithAccessToken(
    {
      to: to.join(", "), subject: test ? testModeSubject(mail.subject) : mail.subject, body: mail.body,
      attachments: workDate ? await scheduleSheet(admin, workDate) : [],
    }, token);
  return true;
}

const toLine = (r: CheckinRow): JobLine => ({
  job: shortJobName(r.projects?.name ?? "Job"), status: r.status, proposal: r.proposal, final: r.final_plan,
});

/** The PDF that goes with the email. The email still goes out if the PDF can't be made. */
async function scheduleSheet(admin: Admin, workDate: string) {
  try {
    const pdf = schedulePdf(dayLabel(workDate), (await loadCheckins(admin, workDate)).map((r) => {
      const { address, city } = r.projects ?? {};
      const place = address && city && !address.toLowerCase().includes(city.toLowerCase()) ? `${address}, ${city}` : address;
      return { ...toLine(r), address: place || null, color: projectColor(r.project_id) };
    }));
    return [{ filename: `Penney-Schedule-${workDate}.pdf`, mimeType: "application/pdf", content: pdf.toString("base64") }];
  } catch (e) {
    console.error("[tomorrow] schedule PDF failed", e instanceof Error ? e.message.slice(0, 300) : "unknown");
    return [];
  }
}

/**
 * Make the plan and put it on the board. The 7:30 pass is the same thing over
 * again with the reports and emails that came in since. A job somebody
 * answered by hand is theirs and stays as they left it.
 */
async function plan(admin: Admin, today: string, workDate: string, mode: TomorrowMode, only?: Set<string>) {
  const made = await buildProposals(admin, { today, workDate, log: true }), { usedAi, nameOf } = made;
  // The board alone is not a plan worth showing a client. The next tick tries again.
  if (!usedAi) throw new Error("The AI plan did not come back");
  // During the day: the jobs somebody just called about, and the ones he already put on the board for that day, so nobody is in two places.
  const his = only ? new Set((await loadCheckins(admin, workDate)).filter((r) => r.board_phase_ids.length).map((r) => r.project_id)) : null;
  const jobs = only ? made.jobs.filter((j) => only.has(j.projectId) || his!.has(j.projectId)) : made.jobs;
  if (!jobs.length) return { jobs: 0 };
  const { error } = await admin.from("schedule_checkins").upsert(jobs.map((j) => ({
    project_id: j.projectId, work_date: workDate, pm_profile_id: j.pmId, proposal: j.proposal, before_people: j.before,
  })), { onConflict: "project_id,work_date", ignoreDuplicates: true });
  if (error) throw new Error(error.message);
  const next = new Map(jobs.map((j) => [j.projectId, j.proposal]));
  const items = (await loadCheckins(admin, workDate)).filter((r) => !r.answered_by)
    .flatMap((row) => { const p = next.get(row.project_id); return p ? [{ row, next: p }] : []; });
  if (mode === "team") {
    const who = await people(admin);
    return { jobs: jobs.length, ...await writeBoard(admin, workDate, items, who.jorge.id, nameOf) };
  }
  for (const { row, next: proposal } of items) {
    const { error: saveError } = await admin.from("schedule_checkins")
      .update({ proposal, updated_at: new Date().toISOString() }).eq("id", row.id).is("answered_by", null);
    if (saveError) throw new Error(saveError.message);
  }
  return { jobs: jobs.length };
}

/**
 * People just told him something on the phone about the next work day: change
 * the board now instead of tonight. Same rules as the evening, so what the
 * office put there stays. Never while the evening steps are running.
 */
export async function planAfterCalls(admin: Admin, projectIds: string[], now = new Date()) {
  const mode = await tomorrowMode(admin), { hour } = etParts(now), today = todayET(now);
  if (mode !== "team" || (hour >= 18 && hour < 21)) return { skipped: "the evening schedule has it" };
  return plan(admin, today, workDateAfter(today), mode, new Set(projectIds));
}

const officeList = (mode: TomorrowMode) => (mode === "team" ? OFFICE_EMAILS : [JORGE_EMAIL]);

async function office(admin: Admin, workDate: string, mode: TomorrowMode) {
  const rows = await loadCheckins(admin, workDate);
  if (!rows.length) return { jobs: 0, sent: false };
  const who = await people(admin);
  const mail = officeEmail(dayLabel(workDate), rows.map(toLine), APP_URL + TOMORROW_PATH);
  return { jobs: rows.length, sent: await sendEmail(admin, who.jorge.id, officeList(mode), mail, workDate) };
}

/** Somebody changed the plan by hand after the 8 PM email: one short line to the same people. */
export async function sendLateChange(admin: Admin, row: CheckinRow, text: string) {
  const { data } = await admin.from("schedule_checkin_runs").select("step").eq("work_date", row.work_date).eq("step", "office").maybeSingle();
  if (!data) return;
  const mode = await tomorrowMode(admin);
  if (mode === "off") return;
  const who = await people(admin);
  const job = shortJobName(row.projects?.name ?? "Job");
  await sendEmail(admin, who.jorge.id, officeList(mode), {
    subject: `Schedule change for ${dayLabel(row.work_date)}: ${job}`,
    body: `<b>${escapeHtml(job)}:</b> ${escapeHtml(text)}`,
  }, row.work_date);
}

/** Called every 15 minutes. Does at most one step, each one once per work day. */
export async function runTomorrowSchedule(admin: Admin, now: Date) {
  const mode = await tomorrowMode(admin);
  if (mode === "off") return { skipped: "off" };
  const p = etParts(now);
  const minute = p.hour * 60 + p.minute;
  const today = todayET(now);
  const workDate = workDateAfter(today);
  const { data: runs, error } = await admin.from("schedule_checkin_runs").select("step").eq("work_date", workDate);
  if (error) throw new Error(error.message);
  const step = stepDue(minute, new Set((runs ?? []).map((r) => r.step as Step)));
  if (!step) return { skipped: "nothing due", workDate };

  // Claim it first: if two runs overlap, the second one stops here.
  const { error: claimError } = await admin.from("schedule_checkin_runs").insert({ work_date: workDate, step });
  if (claimError) {
    if (claimError.code === "23505") return { skipped: "already running", workDate, step };
    throw new Error(claimError.message);
  }
  try {
    const result = step === "office" ? await office(admin, workDate, mode) : await plan(admin, today, workDate, mode);
    return { workDate, step, mode, ...result };
  } catch (e) {
    // Let the next tick try again.
    await admin.from("schedule_checkin_runs").delete().eq("work_date", workDate).eq("step", step);
    if (step === "ask" && minute >= LAST_TRY) await sayItFailed(admin, workDate);
    throw e;
  }
}

/** A quiet miss would leave the crew and the clients with an empty day and nobody knowing. */
async function sayItFailed(admin: Admin, workDate: string) {
  try {
    const { jorge } = await people(admin);
    await sendEmail(admin, jorge.id, [JORGE_EMAIL], {
      subject: `The schedule for ${dayLabel(workDate)} didn't get made`,
      body: `The evening schedule failed tonight, so the Job Board has nothing new for ${escapeHtml(dayLabel(workDate))}.\n\n<a href="${APP_URL}/board">Open the Job Board</a>`,
    });
  } catch (e) {
    console.error("[tomorrow] could not report the failure", e instanceof Error ? e.message.slice(0, 300) : "unknown");
  }
}

/** The whole evening on paper: every job's plan. Writes nothing, sends nothing. */
export async function previewTomorrow(admin: Admin, today: string) {
  const workDate = workDateAfter(today);
  const { jobs, usedAi } = await buildProposals(admin, { today, workDate, log: false });
  return { today, workDate, usedAi, jobs };
}
