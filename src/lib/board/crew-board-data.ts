import "server-only";
import { actualWorkByDay, type ActualWork, type WorkLog } from "./actual-work";

import { createClient } from "@/lib/supabase/server";
import { addDays, dateToStr, isClockInRow } from "./board-data";
import { projectColor } from "./crew-colors";
import { isDayRow } from "./day-row";
import { holidaysBetween, type Holiday } from "./holidays";
import { getSiteForecasts, siteKey, type DayWeather } from "@/lib/weather/forecast";
import { isNonInstallerSub } from "@/lib/schedule/trade-keywords";
import { etTimeLabel } from "@/lib/sub-portal/et-day";
import { isParkedPlanStep } from "@/lib/schedule/parked";

/**
 * The crew board — who is where, each day.
 *
 * The lanes view answers "what's happening on each job". This answers the
 * question Jorge actually plans by: "what is each person doing tomorrow".
 * Same table underneath — `schedule_phases` — read sideways: every phase that
 * assigns a person lands in that person's row on every day it covers.
 *
 * Rows the board writes are tagged `event_type = 'crew'` (one person, one
 * job, a run of days). Rows from anywhere else — clock-ins, the schedule chat,
 * the project page — show up too, marked so the editor knows not to reshape
 * them. Nothing here is a second copy of the schedule; it IS the schedule.
 */

/** Weeks before the current one to load — lets Jorge look back at last week. */
const WEEKS_BACK = 1;
/** Weeks after the current one, inclusive of it. */
const WEEKS_FORWARD = 5;

/** Board-written rows carry this event type. */
export const CREW_EVENT_TYPE = "crew";

// Jorge requested these people stay off the crew board. This only controls
// board visibility; employee records and schedule assignments remain intact.
const HIDDEN_CREW_EMPLOYEE_IDS = new Set([
  "55b6a2b6-9e46-479c-a0e5-a2e4645a53d3", // Howie Clickstein
  "d03d9f89-d291-4fc1-8dd7-90cac434ee0d", // Rick Donnelly
]);

export interface CrewPerson {
  /** `emp:<id>` or `sub:<id>` — the grid key. */
  key: string;
  kind: "employee" | "sub";
  id: string;
  name: string;
  title: string | null;
  /** A lumberyard, dumpster or other delivery, not somebody doing the work. */
  supplier?: boolean;
}

/**
 * `board` — a day plan (lib/board/day-row.ts), fully editable here.
 * `sub`   — the sub proposed it from their portal (`event_type = 'work'`).
 * `schedule` — a master-schedule phase, a meeting, an inspection. Read-only
 *              here; the most this board will do is take a person off it.
 */
export type CellSource = "board" | "sub" | "schedule";

export interface CrewCell {
  phaseId: string;
  masterPhaseId?: string | null;
  projectId: string | null;
  projectName: string;
  projectNumber: string;
  /** What they're doing — the phase name. */
  name: string;
  color: string;
  confirmed: boolean;
  /**
   * Where the row came from. Only `board` rows may be split, extended or
   * deleted here; the others belong to the master schedule or to a sub.
   */
  source: CellSource;
  /** More than one person is on this phase. */
  shared: boolean;
  status: string;
  startDate: string;
  endDate: string;
}

export interface CrewDay {
  str: string;
  dayName: string;
  label: string;
  isToday: boolean;
  isPast: boolean;
  isWeekend: boolean;
  /** Set on a holiday. `closed` means Penney is shut that day. */
  holiday: Holiday | null;
  /** North Shore forecast. Undefined past the 16-day horizon. */
  weather: DayWeather | null;
}

export interface CrewWeek {
  start: string;
  label: string;
  days: CrewDay[];
}

export interface CrewProjectOption {
  id: string;
  name: string;
  projectNumber: string;
  status: string;
  color: string;
  /** Short number — "133" — which is how the office says a job out loud. */
  shortNumber: string;
  /** Somebody is scheduled on it inside the board window. */
  running: boolean;
  /** How the picker groups it. */
  group: "running" | "active" | "contracted";
}

export interface CrewBoardData {
  actualWork: Record<string, Record<string, ActualWork[]>>;
  actualWorkUnavailable: boolean;
  todayStr: string;
  /** Index into `weeks` of the week containing today. */
  thisWeekIndex: number;
  weeks: CrewWeek[];
  people: CrewPerson[];
  /** personKey → date → phases covering that person that day. */
  cells: Record<string, Record<string, CrewCell[]>>;
  /** Jobs the editor can assign someone to. */
  projects: CrewProjectOption[];
  /** Every active sub that installs (no lumberyards or designers), for adding a sub row. */
  subs: { id: string; name: string }[];
  /** First names of the crew and the subs' people, lowercase. */
  names: string[];
}

/** A sub's day at a job from the portal (QR scan, post, clock). Presence, not payroll. */
interface VisitRow {
  project_id: string;
  subcontractor_id: string;
  visit_date: string;
  first_seen_at: string | null;
  posts: number | null;
  photos: number | null;
}

interface PhaseRow {
  id: string;
  master_phase_id: string | null;
  project_id: string | null;
  name: string;
  start_date: string;
  end_date: string;
  status: string;
  color: string | null;
  event_type: string | null;
  is_confirmed: boolean | null;
  assigned_employee_ids: string[] | null;
  assigned_sub_ids: string[] | null;
  phase_scope: string | null;
  planned_start_date: string | null;
  estimate_line_item_id: string | null;
  is_manually_scheduled: boolean | null;
}

/** Field roster — the people who get a row without being scheduled first. */
const FIELD_TITLE = /carpenter|laborer|field lead|foreman/i;

function rosterRank(title: string | null) {
  const t = title ?? "";
  if (/lead|foreman/i.test(t)) return 0;
  if (/carpenter/i.test(t)) return 1;
  if (/apprentice/i.test(t)) return 2;
  return 3;
}

const GROUP_RANK: Record<CrewProjectOption["group"], number> = {
  running: 0,
  active: 1,
  contracted: 2,
};

/** Day plans can be moved here; sub-portal rows are `work`; the rest is the job's own schedule. */
function cellSource(p: PhaseRow): CellSource {
  if (isDayRow(p)) return "board";
  if (p.event_type === "work") return "sub";
  return "schedule";
}

function mondayOf(d: Date) {
  const r = new Date(d);
  r.setHours(0, 0, 0, 0);
  r.setDate(r.getDate() - ((r.getDay() + 6) % 7));
  return r;
}

function buildWeeks(
  todayStr: string,
  weather: Map<string, DayWeather>,
): { weeks: CrewWeek[]; thisWeekIndex: number } {
  const thisMonday = mondayOf(new Date(`${todayStr}T12:00:00`));
  const first = addDays(thisMonday, -7 * WEEKS_BACK);
  const last = addDays(first, 7 * (WEEKS_BACK + WEEKS_FORWARD) - 1);
  const holidays = holidaysBetween(dateToStr(first), dateToStr(last));
  const weeks: CrewWeek[] = [];
  for (let w = 0; w < WEEKS_BACK + WEEKS_FORWARD; w++) {
    const start = addDays(first, 7 * w);
    const days: CrewDay[] = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(start, i);
      const str = dateToStr(d);
      return {
        str,
        dayName: d.toLocaleDateString("en-US", { weekday: "short" }),
        label: d.toLocaleDateString("en-US", { month: "numeric", day: "numeric" }),
        isToday: str === todayStr,
        isPast: str < todayStr,
        isWeekend: d.getDay() === 0 || d.getDay() === 6,
        holiday: holidays.get(str) ?? null,
        weather: weather.get(str) ?? null,
      };
    });
    const end = addDays(start, 6);
    const sameMonth = start.getMonth() === end.getMonth();
    const label = sameMonth
      ? `${start.toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${end.getDate()}`
      : `${start.toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${end.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
    weeks.push({ start: dateToStr(start), label, days });
  }
  return { weeks, thisWeekIndex: WEEKS_BACK };
}

export async function getCrewBoardData(): Promise<CrewBoardData> {
  const supabase = await createClient();
  const todayStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());

  // One regional reading. The crew board is organised by person, not by site,
  // and a carpenter's row can cover three towns in a week — a North Shore
  // forecast is the honest granularity here. Per-jobsite detail lives on the
  // lanes board, which knows which job each bar belongs to.
  const forecastsPromise = getSiteForecasts([{ latitude: null, longitude: null }]);
  const { weeks, thisWeekIndex } = buildWeeks(todayStr, new Map());
  const firstStr = weeks[0].days[0].str;
  const lastStr = weeks[weeks.length - 1].days[6].str;

  const [{ data: employeeRows }, { data: subRows }, { data: phaseRows }, { data: projectRows }, { data: visitRows }] =
    await Promise.all([
      supabase
        .from("employees")
        .select("id, profile_id, first_name, last_name, title, status")
        .eq("status", "active"),
      supabase
        .from("subcontractors")
        .select("id, company_name, contact_name, trades, is_active")
        .eq("is_active", true)
        .order("company_name"),
      supabase
        .from("schedule_phases")
        .select(
          "id, project_id, name, start_date, end_date, status, color, event_type, is_confirmed, assigned_employee_ids, assigned_sub_ids, phase_scope, planned_start_date, estimate_line_item_id, master_phase_id, is_manually_scheduled",
        )
        .lte("start_date", lastStr)
        .gte("end_date", firstStr)
        .order("start_date"),
      supabase
        .from("projects")
        .select("id, name, project_number, status")
        .in("status", ["in_progress", "contracted"])
        .eq("is_overhead", false)
        .order("name"),
      // Subs who were at a job in the window, from their portal. Office-read
      // only; anyone else (or a read error) just gets no visit rows.
      supabase
        .from("sub_site_visits")
        .select("project_id, subcontractor_id, visit_date, first_seen_at, posts, photos")
        .gte("visit_date", firstStr)
        .lte("visit_date", lastStr),
    ]);
  const visits = (visitRows ?? []) as VisitRow[];

  // Clock-in leftovers are attendance, not a plan — the actual-work mark in
  // the corner of the day already says who worked where. A "From Estimate"
  // step still parked on its placeholder day isn't a scheduled day either,
  // even with the awarded sub pre-filled on it.
  const phases = ((phaseRows ?? []) as PhaseRow[]).filter(
    (p) =>
      !isClockInRow(p) &&
      !isParkedPlanStep(p) &&
      ((p.assigned_employee_ids?.length ?? 0) > 0 || (p.assigned_sub_ids?.length ?? 0) > 0),
  );

  // ── Projects: the picker list plus anything a phase points at ──
  //
  // `running` is what makes the picker useful: the jobs somebody is already
  // scheduled on inside this window float to the top, because those are the
  // ones Jorge is moving people between. Filled in below, once the phases
  // have been read.
  type ProjectRow = { id: string; name: string; project_number: string; status: string };
  const projectById = new Map<string, CrewProjectOption>();
  const addProject = (p: ProjectRow) =>
    projectById.set(p.id, {
      id: p.id,
      name: p.name,
      projectNumber: p.project_number,
      shortNumber: (p.project_number ?? "").replace(/^PC-\d{4}-/, ""),
      status: p.status,
      color: projectColor(p.id),
      running: false,
      group: p.status === "contracted" ? "contracted" : "active",
    });
  for (const p of (projectRows ?? []) as ProjectRow[]) addProject(p);
  const missing = Array.from(
    new Set(
      phases
        .map((p) => p.project_id)
        .filter((id): id is string => !!id && !projectById.has(id)),
    ),
  );
  if (missing.length) {
    const { data: extra } = await supabase
      .from("projects")
      .select("id, name, project_number, status")
      .in("id", missing);
    for (const p of (extra ?? []) as ProjectRow[]) addProject(p);
  }

  // A job somebody is scheduled on in this window is a running job.
  for (const p of phases) {
    if (!p.project_id) continue;
    const opt = projectById.get(p.project_id);
    if (opt) {
      opt.running = true;
      if (opt.group !== "contracted") opt.group = "running";
    }
  }

  // ── People: the field roster, plus anyone else who is scheduled ──
  const employees = ((employeeRows ?? []) as {
    id: string;
    first_name: string | null;
    last_name: string | null;
    title: string | null;
  }[]).filter((e) => !HIDDEN_CREW_EMPLOYEE_IDS.has(e.id)).map((e) => ({
    id: e.id,
    name: [e.first_name, e.last_name].filter(Boolean).join(" ").trim() || "Unnamed",
    title: e.title,
  }));
  const employeeById = new Map(employees.map((e) => [e.id, e]));

  const subDirectory = (subRows ?? []) as {
    id: string;
    company_name: string | null;
    contact_name: string | null;
    trades: string[] | null;
  }[];
  const subs = subDirectory.map((s) => ({
    id: s.id,
    name: s.company_name?.trim() || s.contact_name?.trim() || "Unnamed sub",
  }));
  const subById = new Map(subs.map((s) => [s.id, s]));
  const suppliers = new Set(subDirectory.filter((s) => isNonInstallerSub(s)).map((s) => s.id));

  const scheduledEmp = new Set<string>();
  const scheduledSub = new Set<string>();
  for (const p of phases) {
    for (const id of p.assigned_employee_ids ?? []) scheduledEmp.add(id);
    for (const id of p.assigned_sub_ids ?? []) scheduledSub.add(id);
  }

  const people: CrewPerson[] = [];
  const roster = employees
    .filter((e) => (FIELD_TITLE.test(e.title ?? "") || scheduledEmp.has(e.id)) && !/test/i.test(e.title ?? ""))
    .sort((a, b) => rosterRank(a.title) - rosterRank(b.title) || a.name.localeCompare(b.name));
  for (const e of roster) {
    people.push({ key: `emp:${e.id}`, kind: "employee", id: e.id, name: e.name, title: e.title });
  }
  for (const id of scheduledSub) {
    const s = subById.get(id);
    if (!s) continue;
    people.push({ key: `sub:${id}`, kind: "sub", id, name: s.name, title: null, supplier: suppliers.has(id) });
  }
  // A sub who checked in somewhere this window gets a row even with nothing
  // scheduled — that's the gap the office needs to see. Linked-but-idle subs
  // don't; "+ Sub row" adds anyone else by hand.
  for (const id of new Set(visits.map((v) => v.subcontractor_id))) {
    const s = subById.get(id);
    if (!s || scheduledSub.has(id)) continue;
    people.push({ key: `sub:${id}`, kind: "sub", id, name: s.name, title: null, supplier: suppliers.has(id) });
  }

  // ── Cells ──
  const cells: Record<string, Record<string, CrewCell[]>> = {};
  const put = (key: string, date: string, cell: CrewCell) => {
    const row = (cells[key] ??= {});
    (row[date] ??= []).push(cell);
  };

  for (const p of phases) {
    const proj = p.project_id ? projectById.get(p.project_id) : undefined;
    const assignees = (p.assigned_employee_ids?.length ?? 0) + (p.assigned_sub_ids?.length ?? 0);
    const cell: CrewCell = {
      phaseId: p.id,
      masterPhaseId: p.master_phase_id,
      projectId: p.project_id,
      projectName: proj?.name ?? "No project",
      projectNumber: proj?.projectNumber ?? "",
      name: p.name,
      color: projectColor(p.project_id),
      confirmed: !!p.is_confirmed,
      source: cellSource(p),
      shared: assignees > 1,
      status: p.status,
      startDate: p.start_date,
      endDate: p.end_date,
    };
    const start = p.start_date < firstStr ? firstStr : p.start_date;
    const end = p.end_date > lastStr ? lastStr : p.end_date;
    for (let d = new Date(`${start}T00:00:00`); dateToStr(d) <= end; d = addDays(d, 1)) {
      const str = dateToStr(d);
      for (const id of p.assigned_employee_ids ?? []) {
        if (employeeById.has(id)) put(`emp:${id}`, str, cell);
      }
      for (const id of p.assigned_sub_ids ?? []) {
        if (subById.has(id)) put(`sub:${id}`, str, cell);
      }
    }
  }

  // Read actual attendance separately so it cannot replace or move planned work.
  const { data: workLogs, error: workError } = await supabase.from("daily_logs")
    .select("id, author_id, project_id, estimate_line_item_id, started_at, ended_at, status, text")
    .gte("started_at", firstStr + "T00:00:00Z")
    .lte("started_at", new Date().toISOString()).order("started_at", { ascending: true });
  const logs = (workLogs ?? []) as WorkLog[];
  const projectIds = [...new Set([...logs.map(l => l.project_id), ...visits.map(v => v.project_id)].filter((id): id is string => !!id))];
  const lineIds = [...new Set(logs.map(l => l.estimate_line_item_id).filter((id): id is string => !!id))];
  const [actualProjects, actualLines] = await Promise.all([
    projectIds.length ? supabase.from("projects").select("id, name").in("id", projectIds) : { data: [] },
    lineIds.length ? supabase.from("estimate_line_items").select("id, description").in("id", lineIds) : { data: [] },
  ]);
  const actualProjectNames = new Map((actualProjects.data ?? []).map(p => [p.id, p.name]));
  const actualWork = actualWorkByDay(logs, employeeRows ?? [],
    actualProjectNames,
    new Map((actualLines.data ?? []).map(l => [l.id, l.description])), cells);

  // A sub's portal check-in marks his day the way a shift marks a worker's.
  // Sub posts have no author, so they never reach actualWorkByDay.
  for (const v of visits) {
    if (!subById.has(v.subcontractor_id)) continue;
    const key = `sub:${v.subcontractor_id}`;
    const entries = ((actualWork[key] ??= {})[v.visit_date] ??= []);
    if (entries.some((e) => e.projectId === v.project_id)) continue;
    const posts = v.posts ?? 0;
    const photos = v.photos ?? 0;
    entries.push({
      projectId: v.project_id,
      projectName: actualProjectNames.get(v.project_id) ?? projectById.get(v.project_id)?.name ?? "Project",
      task: [
        v.first_seen_at ? `On site from ${etTimeLabel(v.first_seen_at)}` : "On site",
        `${posts} post${posts === 1 ? "" : "s"}`,
        photos ? `${photos} photo${photos === 1 ? "" : "s"}` : null,
      ].filter(Boolean).join(" · "),
      clockedIn: false,
      differsFromPlan: !(cells[key]?.[v.visit_date] ?? []).some((c) => c.confirmed && c.projectId === v.project_id),
    });
  }

  // Include workers with actual shifts even if nobody scheduled them first.
  for (const key of Object.keys(actualWork)) {
    if (people.some(p => p.key === key)) continue;
    const employee = employeeById.get(key.slice(4));
    if (employee) people.push({ key, kind: "employee", id: employee.id, name: employee.name, title: employee.title });
  }
  const forecasts = await forecastsPromise;
  const regional = forecasts.get(siteKey(null))?.days;
  for (const week of weeks) {
    for (const day of week.days) day.weather = regional?.get(day.str) ?? null;
  }

  return {
    actualWork,
    actualWorkUnavailable: !!workError,
    todayStr,
    thisWeekIndex,
    weeks,
    people,
    cells,
    projects: Array.from(projectById.values())
      .filter((p) => p.status === "in_progress" || p.status === "contracted")
      .sort((a, b) => GROUP_RANK[a.group] - GROUP_RANK[b.group] || a.name.localeCompare(b.name)),
    subs: subs.filter((s) => !suppliers.has(s.id)),
    names: [...new Set(
      [...employees.map((e) => e.name), ...subDirectory.map((s) => s.contact_name ?? "")]
        .map((n) => n.trim().split(/\s+/)[0]?.toLowerCase()).filter((n): n is string => !!n && n.length > 2),
    )],
  };
}
