import "server-only";
import { holidaysBetween } from "@/lib/board/holidays";
import { sendEmailWithAccessToken } from "@/lib/google/gmail";
import { keyUuid } from "@/lib/ids/key-uuid";
import { getServerGmailAccessToken } from "@/lib/notifications/tagged-mentions";
import { isNotificationTestMode, testModeSubject } from "@/lib/notifications/test-mode";
import { sendPushToUser } from "@/lib/push/send";
import { addDays, etParts, todayET, weekdayOf } from "@/lib/sub-portal/et-day";
import { shortJobName } from "@/lib/subs/sub-digest";
import type { createAdminClient } from "@/lib/supabase/admin";
import {
  askEmail, askNotice, escapeHtml, needsAnswer, nextWorkday, officeEmail, stepDue,
  type CheckinStatus, type FinalPlan, type JobLine, type PlanPerson, type Proposal, type Step,
} from "./plan";
import { buildProposals, type JobProposal } from "./propose";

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
  board_phase_id: string | null;
  projects: { name: string; assigned_pm: string | null } | null;
}
export const CHECKIN_COLUMNS =
  "id, project_id, work_date, pm_profile_id, proposal, before_people, status, final_plan, answered_at, board_phase_id, projects(name, assigned_pm)";

export async function loadCheckins(admin: Admin, workDate: string): Promise<CheckinRow[]> {
  const { data, error } = await admin.from("schedule_checkins").select(CHECKIN_COLUMNS).eq("work_date", workDate);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as CheckinRow[]).sort((a, b) =>
    (a.projects?.name ?? "").localeCompare(b.projects?.name ?? ""));
}

interface Person { id: string; email: string | null; full_name: string | null }
const firstName = (p: Person | undefined) => p?.full_name?.trim().split(/\s+/)[0] ?? "there";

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

async function sendEmail(admin: Admin, senderId: string, to: string[], mail: { subject: string; body: string }) {
  if (!canSend()) return false;
  const token = await getServerGmailAccessToken(admin, senderId);
  if (!token) throw new Error("No connected Gmail account");
  const test = await isNotificationTestMode(admin);
  await sendEmailWithAccessToken(
    { to: to.join(", "), subject: test ? testModeSubject(mail.subject) : mail.subject, body: mail.body }, token);
  return true;
}

export interface Ask { to: Person; jobs: { job: string; proposal: Proposal }[] }

/** Who gets asked about what. A job with no PM goes to Jorge; in the trial, everything does. */
function groupAsks(rows: { job: string; pmId: string | null; proposal: Proposal }[], mode: TomorrowMode, who: Awaited<ReturnType<typeof people>>): Ask[] {
  const asks = new Map<string, Ask>();
  for (const r of rows) {
    if (!needsAnswer(r.proposal)) continue;
    const to = (mode === "team" && r.pmId && who.byId.get(r.pmId)) || who.jorge;
    if (!asks.has(to.id)) asks.set(to.id, { to, jobs: [] });
    asks.get(to.id)!.jobs.push({ job: r.job, proposal: r.proposal });
  }
  return [...asks.values()];
}

/** One alert per PM covering all their jobs. A PM with no phone alerts on gets an email instead. */
async function deliverAsks(admin: Admin, asks: Ask[], workDate: string, reminder: boolean, senderId: string) {
  if (!canSend()) return { alerted: 0, emailed: 0 };
  const label = dayLabel(workDate);
  let alerted = 0;
  let emailed = 0;
  let failed = 0;
  for (const ask of asks) {
    const notice = askNotice(label, ask.jobs, reminder);
    const { data: added, error } = await admin.from("app_notifications").upsert(
      {
        recipient_profile_id: ask.to.id, kind: "post", title: notice.title.slice(0, 200), body: notice.body.slice(0, 500),
        url: TOMORROW_PATH, source_type: "schedule_checkin",
        source_id: keyUuid(`schedule_checkin:${workDate}:${reminder ? "remind" : "ask"}`),
      },
      { onConflict: "recipient_profile_id,source_type,source_id", ignoreDuplicates: true },
    ).select("id");
    if (error) throw new Error(error.message);
    if (!added?.length) continue; // a retry: this person already has it
    // One person's dead phone or bounced email must not cost the next PM theirs.
    try {
      const pushed = await sendPushToUser(admin, ask.to.id, {
        title: notice.title, body: notice.body.slice(0, 180), url: TOMORROW_PATH, tag: `tomorrow-${workDate}`,
      });
      if (pushed > 0) alerted++;
      else if (ask.to.email) {
        await sendEmail(admin, senderId, [ask.to.email], askEmail(firstName(ask.to), label, ask.jobs, APP_URL + TOMORROW_PATH));
        emailed++;
      }
    } catch (e) {
      failed++;
      console.error("[tomorrow] could not reach a PM", { profile: ask.to.id, error: e instanceof Error ? e.message.slice(0, 300) : "unknown" });
      await admin.from("app_notifications").delete().eq("id", added[0].id);
    }
  }
  if (failed) throw new Error(`${failed} of ${asks.length} PMs not reached`);
  return { alerted, emailed };
}

const seed = (j: JobProposal, workDate: string) => ({
  project_id: j.projectId, work_date: workDate, pm_profile_id: j.pmId, proposal: j.proposal, before_people: j.before,
});
const toLine = (r: CheckinRow, who: Map<string, Person>): JobLine => ({
  job: shortJobName(r.projects?.name ?? "Job"),
  pm: r.pm_profile_id ? firstName(who.get(r.pm_profile_id)) : "no PM",
  status: r.status, proposal: r.proposal, before: r.before_people, final: r.final_plan,
});

async function ask(admin: Admin, today: string, workDate: string, mode: TomorrowMode) {
  let rows = await loadCheckins(admin, workDate);
  if (!rows.length) {
    const { jobs } = await buildProposals(admin, { today, workDate, log: true });
    if (!jobs.length) return { jobs: 0 };
    const { error } = await admin.from("schedule_checkins")
      .upsert(jobs.map((j) => seed(j, workDate)), { onConflict: "project_id,work_date", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
    rows = await loadCheckins(admin, workDate);
  }
  const who = await people(admin);
  const open = rows.filter((r) => r.status === "pending");
  const sent = await deliverAsks(admin, groupAsks(open.map((r) => ({
    job: shortJobName(r.projects?.name ?? "Job"), pmId: r.pm_profile_id, proposal: r.proposal,
  })), mode, who), workDate, false, who.jorge.id);
  return { jobs: rows.length, ...sent };
}

/** 7:30: take in EODs that landed since the ask, then nudge whoever hasn't answered. */
async function remind(admin: Admin, today: string, workDate: string, mode: TomorrowMode, askedAt: string) {
  const pending = (await loadCheckins(admin, workDate)).filter((r) => r.status === "pending" && needsAnswer(r.proposal));
  if (!pending.length) return { pending: 0 };
  const { count, error } = await admin.from("daily_logs").select("id", { count: "exact", head: true })
    .in("project_id", pending.map((r) => r.project_id))
    .or(`report_submitted_at.gt."${askedAt}",ended_at.gt."${askedAt}"`);
  if (error) throw new Error(error.message);
  if (count) {
    const fresh = await buildProposals(admin, { today, workDate, log: true });
    // Without the AI the board alone is a step back from the first proposal.
    if (fresh.usedAi) {
      const open = new Set(pending.map((r) => r.project_id));
      const late = fresh.jobs.filter((j) => open.has(j.projectId) && j.lastLogAt && Date.parse(j.lastLogAt) > Date.parse(askedAt));
      for (const j of late) {
        const { error: saveError } = await admin.from("schedule_checkins")
          .update({ proposal: j.proposal, updated_at: new Date().toISOString() })
          .eq("project_id", j.projectId).eq("work_date", workDate).eq("status", "pending");
        if (saveError) throw new Error(saveError.message);
      }
    }
  }
  const who = await people(admin);
  const open = (await loadCheckins(admin, workDate)).filter((r) => r.status === "pending");
  const sent = await deliverAsks(admin, groupAsks(open.map((r) => ({
    job: shortJobName(r.projects?.name ?? "Job"), pmId: r.pm_profile_id, proposal: r.proposal,
  })), mode, who), workDate, true, who.jorge.id);
  return { pending: open.length, ...sent };
}

const officeList = (mode: TomorrowMode) => (mode === "team" ? OFFICE_EMAILS : [JORGE_EMAIL]);

async function office(admin: Admin, workDate: string, mode: TomorrowMode) {
  const rows = await loadCheckins(admin, workDate);
  if (!rows.length) return { jobs: 0, sent: false };
  const who = await people(admin);
  const mail = officeEmail(dayLabel(workDate), rows.map((r) => toLine(r, who.byId)), APP_URL + TOMORROW_PATH);
  return { jobs: rows.length, sent: await sendEmail(admin, who.jorge.id, officeList(mode), mail) };
}

/** A PM answered or changed something after the 8 PM email: one short line to the same people. */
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
  });
}

/** Called every 15 minutes. Does at most one step, each one once per work day. */
export async function runTomorrowSchedule(admin: Admin, now: Date) {
  const mode = await tomorrowMode(admin);
  if (mode === "off") return { skipped: "off" };
  const p = etParts(now);
  const minute = p.hour * 60 + p.minute;
  const today = todayET(now);
  const workDate = workDateAfter(today);
  const { data: runs, error } = await admin.from("schedule_checkin_runs").select("step, created_at").eq("work_date", workDate);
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
    const askedAt = runs?.find((r) => r.step === "ask")?.created_at as string | undefined;
    const result = step === "ask" ? await ask(admin, today, workDate, mode)
      : step === "remind" ? await remind(admin, today, workDate, mode, askedAt ?? now.toISOString())
      : await office(admin, workDate, mode);
    return { workDate, step, mode, ...result };
  } catch (e) {
    // Let the next tick try again.
    await admin.from("schedule_checkin_runs").delete().eq("work_date", workDate).eq("step", step);
    throw e;
  }
}

/** The whole evening on paper: who would be asked what, and the 8 PM email if nobody answered. Writes nothing. */
export async function previewTomorrow(admin: Admin, today: string) {
  const workDate = workDateAfter(today);
  const [{ jobs, usedAi }, who] = await Promise.all([buildProposals(admin, { today, workDate, log: false }), people(admin)]);
  const label = dayLabel(workDate);
  return {
    today, workDate, usedAi, jobs,
    asks: groupAsks(jobs, "team", who).map((a) => ({ to: a.to.full_name, notice: askNotice(label, a.jobs, false) })),
    officeEmail: officeEmail(label, jobs.map((j) => ({
      job: j.job, pm: j.pmId ? firstName(who.byId.get(j.pmId)) : "no PM", status: "pending" as const,
      proposal: j.proposal, before: j.before, final: null,
    })), APP_URL + TOMORROW_PATH),
  };
}
