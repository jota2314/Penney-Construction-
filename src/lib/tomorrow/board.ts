import "server-only";
import { projectColor } from "@/lib/board/crew-colors";
import { CREW_EVENT_TYPE } from "@/lib/board/crew-board-data";
import { revalidateSchedule } from "@/lib/schedule/revalidate";
import type { createAdminClient } from "@/lib/supabase/admin";
import { mergeWithOffice, sameRows, type FinalPlan, type OfficeRow, type PlanPerson, type Proposal } from "./plan";

type Admin = ReturnType<typeof createAdminClient>;

/** Shown on the board where a person's name would be. */
export const AGENT_NAME = "Evening schedule";

export interface BoardCheckin {
  id: string;
  project_id: string;
  work_date: string;
  proposal: Proposal;
  final_plan: FinalPlan | null;
  board_phase_ids: string[];
}
interface DayRow {
  id: string; project_id: string; name: string; start_date: string; end_date: string; status: string | null;
  event_type: string | null; is_confirmed: boolean | null; assigned_employee_ids: string[] | null; assigned_sub_ids: string[] | null;
}

/**
 * Put one evening's plans on the Job Board. A confirmed row is what the crew
 * sees on their phone and the client sees on their portal; a plan that still
 * hangs on somebody goes up unconfirmed, for the office only.
 *
 * The agent only ever replaces its own rows. What the office put on the board
 * for that day stays, a person the office sent elsewhere is not sent here too,
 * and a job whose rows somebody edited since is left alone.
 */
export async function writeBoard(
  admin: Admin, workDate: string, items: { row: BoardCheckin; next: Proposal }[], createdBy: string,
  nameOf: (kind: PlanPerson["kind"], id: string) => string | null,
) {
  const { data, error } = await admin.from("schedule_phases")
    .select("id, project_id, name, start_date, end_date, status, event_type, is_confirmed, assigned_employee_ids, assigned_sub_ids")
    .eq("phase_scope", "daily").lte("start_date", workDate).gte("end_date", workDate).neq("status", "completed").limit(1000);
  if (error) throw new Error(error.message);
  const dayRows = (data ?? []) as DayRow[];
  const peopleOn = (r: DayRow): PlanPerson[] => [
    ...(r.assigned_employee_ids ?? []).map((id) => ({ kind: "employee" as const, id })),
    ...(r.assigned_sub_ids ?? []).map((id) => ({ kind: "sub" as const, id })),
  ].flatMap((p) => { const name = nameOf(p.kind, p.id); return name ? [{ ...p, name }] : []; });
  const agentIds = new Set(items.flatMap((i) => i.row.board_phase_ids));
  const office: OfficeRow[] = dayRows.filter((r) => r.is_confirmed && !agentIds.has(r.id))
    .map((r) => ({ projectId: r.project_id, name: r.name, people: peopleOn(r) }));

  let written = 0;
  let kept = 0;
  for (const { row, next } of items) {
    const mine = dayRows.filter((r) => row.board_phase_ids.includes(r.id));
    const intact = mine.length === row.board_phase_ids.length && mine.every((r) =>
      r.start_date === workDate && r.end_date === workDate && r.status === "not_started"
      && r.name === (row.final_plan?.work ?? row.proposal.work) && r.is_confirmed === !!row.final_plan);
    if (!intact) { kept++; continue; }

    const { plan, firm, add } = mergeWithOffice(row.project_id, next, office);
    // Somebody already covered by an office row needs no second one.
    const wanted = plan && add ? (add.people.length ? add.people.map((p) => [p]) : [[]]) : [];
    const status = !plan ? (next.status === "unknown" ? "pending" : "no_work") : firm ? "confirmed" : "pending";
    const fields = {
      proposal: plan && !firm ? { ...next, status: "work" as const, work: plan.work, people: plan.people, settled: false } : next,
      status, final_plan: plan && firm ? plan : null,
    };
    const unchanged = sameRows(mine.map((r) => ({ name: r.name, firm: !!r.is_confirmed, people: peopleOn(r) })),
      wanted.map((people) => ({ name: plan!.work, firm, people })));

    let ids = row.board_phase_ids;
    if (!unchanged) {
      if (ids.length) {
        const gone = await admin.from("schedule_phases").delete().in("id", ids);
        if (gone.error) throw new Error(gone.error.message);
        // Forget them right away: if the next write fails, the retry must not read this as an office edit.
        await save(admin, row.id, { board_phase_ids: [], board_phase_id: null });
      }
      ids = wanted.map(() => crypto.randomUUID());
      if (ids.length) {
        const added = await admin.from("schedule_phases").insert(wanted.map((people, i) => ({
          id: ids[i], project_id: row.project_id, name: plan!.work, start_date: workDate, end_date: workDate,
          planned_start_date: workDate, planned_end_date: workDate, status: "not_started", sort_order: 0, phase_scope: "daily",
          event_type: people.length ? CREW_EVENT_TYPE : "phase", is_manually_scheduled: true, color: projectColor(row.project_id),
          assigned_employee_ids: people.filter((p) => p.kind === "employee").map((p) => p.id),
          assigned_sub_ids: people.filter((p) => p.kind === "sub").map((p) => p.id),
          is_confirmed: firm, confirmed_at: firm ? new Date().toISOString() : null, confirmed_with: firm ? AGENT_NAME : null,
          created_by: createdBy,
        })));
        if (added.error) throw new Error(added.error.message);
      }
    }
    try {
      await save(admin, row.id, {
        ...fields, board_phase_ids: ids, board_phase_id: wanted.length === 1 && !wanted[0].length ? ids[0] : null,
      });
    } catch (e) {
      if (!unchanged && ids.length) await admin.from("schedule_phases").delete().in("id", ids);
      throw e;
    }
    written++;
    if (!unchanged) revalidateSchedule(row.project_id);
  }
  return { written, kept };
}

/** Only while nobody has answered by hand: a person's answer always wins. */
async function save(admin: Admin, id: string, fields: Record<string, unknown>) {
  const { error } = await admin.from("schedule_checkins")
    .update({ ...fields, updated_at: new Date().toISOString() }).eq("id", id).is("answered_by", null);
  if (error) throw new Error(error.message);
}
