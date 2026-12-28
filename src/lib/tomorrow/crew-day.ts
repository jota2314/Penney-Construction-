import "server-only";
import type { TodayPhase } from "@/lib/actions/daily-logs";
import { holidaysBetween } from "@/lib/board/holidays";
import { workOnDate } from "@/lib/crew/schedule-dates";
import { addDays, weekdayOf } from "@/lib/sub-portal/et-day";
import { createClient } from "@/lib/supabase/server";
import { shortCrewJob, tomorrowForCrew } from "./crew";
import { nextWorkday } from "./plan";

export interface CrewDayJob { id: string; job: string; work: string | null; with: string[] }
export interface CrewNextDay { day: string; isTomorrow: boolean; jobs: CrewDayJob[] }

/**
 * A crew member's next work day. The crew board writes one row per person, so
 * who else is there comes from everybody's confirmed rows on the same job.
 */
export async function crewNextDay(phases: TodayPhase[], today: string, employeeId: string): Promise<CrewNextDay | null> {
  const day = nextWorkday(today, addDays, weekdayOf, (d) => !!holidaysBetween(d, d).get(d)?.closed);
  const mine = tomorrowForCrew(workOnDate(phases, day));
  if (!mine.length) return null;
  const supabase = await createClient();
  const { data: rows, error } = await supabase.from("schedule_phases").select("project_id, assigned_employee_ids")
    .in("project_id", mine.map((p) => p.project_id)).eq("is_confirmed", true).eq("phase_scope", "daily")
    .lte("start_date", day).gte("end_date", day);
  if (error) throw new Error(error.message);
  const ids = [...new Set((rows ?? []).flatMap((r) => (r.assigned_employee_ids ?? []) as string[]))].filter((id) => id !== employeeId);
  const { data: people } = ids.length
    ? await supabase.from("employees").select("id, first_name").in("id", ids)
    : { data: [] as { id: string; first_name: string | null }[] };
  const name = new Map((people ?? []).map((p) => [p.id as string, p.first_name as string | null]));
  return {
    day, isTomorrow: day === addDays(today, 1),
    jobs: mine.map((p) => ({
      id: p.id, job: shortCrewJob(p.project_name), work: p.name === p.project_name ? null : p.name,
      with: [...new Set((rows ?? []).filter((r) => r.project_id === p.project_id)
        .flatMap((r) => ((r.assigned_employee_ids ?? []) as string[]).flatMap((id) => name.get(id) ?? [])))],
    })),
  };
}
