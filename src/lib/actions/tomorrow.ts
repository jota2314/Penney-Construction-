"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getUser } from "@/lib/auth/get-user";
import { canViewJobBoard, isJorge, isProjectScopedRole } from "@/lib/auth/role-access";
import { assignCrewCells, clearCrewJobDay } from "@/lib/actions/crew-board";
import { shortJobName } from "@/lib/subs/sub-digest";
import { todayET } from "@/lib/sub-portal/et-day";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { personKey, planText, tidy, without, WORK_MAX, type FinalPlan, type PlanPerson } from "@/lib/tomorrow/plan";
import { FIELD_TITLE } from "@/lib/tomorrow/propose";
import {
  CHECKIN_COLUMNS, dayLabel, loadCheckins, sendLateChange, tomorrowMode, workDateAfter, type CheckinRow,
} from "@/lib/tomorrow/run";

export interface TomorrowJob {
  id: string;
  job: string;
  pm: string | null;
  mine: boolean;
  status: CheckinRow["status"];
  proposal: CheckinRow["proposal"];
  final: FinalPlan | null;
  /** People the PM can put on it: the crew, then this job's subs. */
  subs: PlanPerson[];
}
export interface TomorrowData {
  label: string;
  /** The evening run is switched on. */
  on: boolean;
  /** Jorge's trial: answers are saved but the board is left alone. */
  trial: boolean;
  jobs: TomorrowJob[];
  crew: PlanPerson[];
}

async function viewer() {
  const user = await getUser();
  if (!user) return null;
  const role = user.profile?.role;
  if (!canViewJobBoard({ role, email: user.profile?.email ?? user.email })) return null;
  return {
    id: user.profile?.id ?? user.id,
    name: user.profile?.full_name?.trim() || "Office",
    ownJobsOnly: isProjectScopedRole(role),
    jorge: isJorge(user.profile?.email ?? user.email),
  };
}

/** The next work day's jobs. A PM sees their own; the office sees them all, their own first. */
export async function getTomorrow(): Promise<TomorrowData | null> {
  const me = await viewer();
  if (!me) return null;
  const admin = createAdminClient();
  const today = todayET();
  // On the day itself the list stays up for late changes only until that evening's plan replaces it.
  const workDate = workDateAfter(today);
  const mode = await tomorrowMode(admin);
  // During the trial only Jorge sees it; for everyone else it is not on yet.
  if (mode === "off" || (mode === "jorge" && !me.jorge)) return { label: dayLabel(workDate), on: false, trial: true, jobs: [], crew: [] };
  const rows = (await loadCheckins(admin, workDate)).filter((r) => !me.ownJobsOnly || r.projects?.assigned_pm === me.id);
  const ids = rows.map((r) => r.project_id);
  const [employees, jobSubs, profiles] = await Promise.all([
    admin.from("employees").select("id, first_name, last_name, title").eq("status", "active").order("first_name"),
    admin.from("project_subcontractors").select("project_id, subcontractors(id, company_name, contact_name)").in("project_id", ids),
    admin.from("profiles").select("id, full_name"),
  ]);
  const failed = employees.error ?? jobSubs.error ?? profiles.error;
  if (failed) throw new Error(failed.message);
  type SubJoin = { project_id: string; subcontractors: { id: string; company_name: string | null; contact_name: string | null } | null };
  const subsOf = (projectId: string) => ((jobSubs.data ?? []) as unknown as SubJoin[]).flatMap((s) =>
    s.project_id === projectId && s.subcontractors
      ? [{ kind: "sub" as const, id: s.subcontractors.id, name: s.subcontractors.company_name ?? s.subcontractors.contact_name ?? "Sub" }]
      : []);
  const pmName = new Map((profiles.data ?? []).map((p) => [p.id as string, (p.full_name as string | null)?.split(/\s+/)[0] ?? null]));
  return {
    label: dayLabel(workDate),
    on: true,
    trial: mode !== "team",
    crew: (employees.data ?? [])
      .filter((e) => FIELD_TITLE.test(e.title ?? "") && !/test/i.test(e.title ?? ""))
      .map((e) => ({ kind: "employee" as const, id: e.id as string, name: (e.first_name ?? e.last_name ?? "Crew") as string })),
    jobs: rows.map((r) => ({
      id: r.id, job: shortJobName(r.projects?.name ?? "Job"),
      pm: r.projects?.assigned_pm ? (pmName.get(r.projects.assigned_pm) ?? null) : null,
      mine: r.projects?.assigned_pm === me.id,
      status: r.status, proposal: r.proposal, final: r.final_plan, subs: subsOf(r.project_id),
    })).sort((a, b) => Number(b.mine) - Number(a.mine)),
  };
}

const answerSchema = z.object({
  id: z.string().uuid(),
  working: z.boolean(),
  work: z.string().max(500),
  people: z.array(z.object({ kind: z.enum(["employee", "sub"]), id: z.string().uuid() })).max(30),
});

/** Somebody changes the agent's plan, or says nobody is there. Writes the board, then the answer. */
export async function answerTomorrow(input: z.infer<typeof answerSchema>): Promise<{ error: string | null; warning?: string }> {
  const parsed = answerSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the plan and try again." };
  const me = await viewer();
  if (!me) return { error: "Not allowed" };
  const admin = createAdminClient();
  const mode = await tomorrowMode(admin);
  if (mode === "off" || (mode === "jorge" && !me.jorge)) return { error: "The evening plan isn't turned on yet." };
  const { data, error } = await admin.from("schedule_checkins").select(CHECKIN_COLUMNS).eq("id", parsed.data.id).maybeSingle();
  if (error) return { error: error.message };
  const row = data as unknown as CheckinRow | null;
  if (!row || (me.ownJobsOnly && row.projects?.assigned_pm !== me.id)) return { error: "That job isn't on your list." };
  if (row.work_date < todayET()) return { error: "That day has passed. Refresh the page." };

  // Names come from the database, never from the browser.
  const idsOf = (kind: PlanPerson["kind"]) => parsed.data.people.filter((p) => p.kind === kind).map((p) => p.id);
  const [emps, subs] = await Promise.all([
    admin.from("employees").select("id, first_name, last_name").in("id", idsOf("employee")),
    admin.from("subcontractors").select("id, company_name, contact_name").in("id", idsOf("sub")),
  ]);
  if (emps.error || subs.error) return { error: (emps.error ?? subs.error)!.message };
  const people: PlanPerson[] = parsed.data.working ? [
    ...emps.data.map((e) => ({ kind: "employee" as const, id: e.id as string, name: (e.first_name ?? e.last_name ?? "Crew") as string })),
    ...subs.data.map((s) => ({ kind: "sub" as const, id: s.id as string, name: (s.company_name ?? s.contact_name ?? "Sub") as string })),
  ] : [];
  const work = parsed.data.working ? tidy(parsed.data.work, WORK_MAX) : "";
  if (parsed.data.working && !work) return { error: "Say what's happening there." };

  let boardPhaseId = row.board_phase_id;
  let warning: string | undefined;
  if (mode === "team") {
    const board = await writeBoard(row, { work, people }, me);
    if (board.error) return { error: board.error };
    boardPhaseId = board.phaseId;
    warning = board.warning;
  }

  const status = parsed.data.working ? "confirmed" : "no_work";
  const { error: saveError } = await admin.from("schedule_checkins").update({
    status, final_plan: parsed.data.working ? { work, people } : null,
    answered_by: me.id, answered_at: new Date().toISOString(), updated_at: new Date().toISOString(), board_phase_id: boardPhaseId,
  }).eq("id", row.id);
  if (saveError) return { error: saveError.message };

  const text = parsed.data.working ? planText({ work, people }) : "Nobody there.";
  const had = row.status === "pending" ? null : row.status === "no_work" ? "Nobody there." : planText(row.final_plan ?? { work: "", people: [] });
  if (text !== had) {
    try {
      await sendLateChange(admin, row, text);
    } catch (e) {
      console.error("[tomorrow] change email failed", { checkin: row.id, error: e instanceof Error ? e.message.slice(0, 300) : "unknown" });
      warning = [warning, "Saved, but the office email didn't go out."].filter(Boolean).join(" ");
    }
  }
  revalidatePath("/board/tomorrow");
  revalidatePath("/crew");
  return { error: null, warning };
}

/**
 * Put the answer on the Job Board as the signed-in PM, through the same crew
 * board actions the office uses. Safe to run twice: placing somebody replaces
 * their row for that job and day.
 */
async function writeBoard(row: CheckinRow, plan: FinalPlan, me: { id: string; name: string }) {
  const supabase = await createClient();
  const { project_id: projectId, work_date: date } = row;
  const fail = (error: string) => ({ error, phaseId: row.board_phase_id, warning: undefined });

  const was = row.final_plan?.people ?? row.proposal.people;
  const had = [...row.before_people, ...without(was, row.before_people)];
  const gone = without(had, plan.people);
  for (const p of gone) {
    const res = await clearCrewJobDay({ personKind: p.kind, personId: p.id, date, projectId });
    if (res.error) return fail(res.error);
  }
  if (plan.people.length) {
    const res = await assignCrewCells({
      cells: plan.people.map((p) => ({ personKind: p.kind, personId: p.id, date })), projectId, scope: plan.work, confirmed: true,
    });
    if (res.error) return fail(res.error);
  }

  // Work with nobody named (an inspection, a delivery) still needs a line on the board.
  let phaseId = row.board_phase_id;
  if (plan.work && !plan.people.length) {
    if (phaseId) {
      const { error } = await supabase.from("schedule_phases").update({
        name: plan.work, is_confirmed: true, confirmed_at: new Date().toISOString(), confirmed_with: me.name,
      }).eq("id", phaseId);
      if (error) return fail(error.message);
    } else {
      const { data, error } = await supabase.from("schedule_phases").insert({
        project_id: projectId, name: plan.work, start_date: date, end_date: date, planned_start_date: date, planned_end_date: date,
        status: "not_started", sort_order: 0, phase_scope: "daily", event_type: "phase", is_manually_scheduled: true,
        is_confirmed: true, confirmed_at: new Date().toISOString(), confirmed_with: me.name, created_by: me.id,
      }).select("id").single();
      if (error) return fail(error.message);
      phaseId = data.id as string;
    }
  } else if (phaseId) {
    const { error } = await supabase.from("schedule_phases").delete().eq("id", phaseId);
    if (error) return fail(error.message);
    phaseId = null;
  }
  revalidatePath("/board");

  // What the crew's phone will still say: somebody on two jobs, or still on this one through a plan step.
  const crew = [...plan.people, ...gone].filter((p) => p.kind === "employee");
  if (!crew.length) return { error: null, phaseId, warning: undefined };
  const { data: covering } = await supabase.from("schedule_phases")
    .select("project_id, assigned_employee_ids, projects(name)")
    .lte("start_date", date).gte("end_date", date).eq("is_confirmed", true).neq("status", "completed")
    .overlaps("assigned_employee_ids", crew.map((p) => p.id));
  const onPlan = new Set(plan.people.map(personKey));
  const notes = new Set<string>();
  for (const c of (covering ?? []) as unknown as { project_id: string; assigned_employee_ids: string[]; projects: { name: string } | null }[]) {
    for (const p of crew) {
      if (!c.assigned_employee_ids.includes(p.id)) continue;
      if (onPlan.has(personKey(p)) && c.project_id !== projectId) notes.add(`${p.name} is also on ${shortJobName(c.projects?.name ?? "another job")} that day.`);
      if (!onPlan.has(personKey(p)) && c.project_id === projectId) notes.add(`${p.name} is still on a plan step here. Take them off on the Job Board.`);
    }
  }
  return { error: null, phaseId, warning: notes.size ? [...notes].join(" ") : undefined };
}
