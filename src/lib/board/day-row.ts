/**
 * A day plan: these people, this job, these days. The Job Board may move,
 * split and clear these. That is what the board itself writes (`crew`) and the
 * weekly plan put in from the whiteboard (daily `phase` rows nobody has started).
 * The job's own steps, inspections and clock-ins are not day plans.
 */
export interface DayRowFields {
  event_type: string | null;
  phase_scope: string | null;
  status: string;
  name: string;
}

export function isDayRow(p: DayRowFields): boolean {
  if (p.event_type === "crew") return true;
  return p.event_type === "phase" && p.phase_scope === "daily" && p.status === "not_started" && !/\binspections?\b/i.test(p.name);
}

/** The same rule as a database filter. Always check the rows with isDayRow after. */
export const DAY_ROW_FILTER = "event_type.eq.crew,and(event_type.eq.phase,phase_scope.eq.daily,status.eq.not_started)";
