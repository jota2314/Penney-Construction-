import type { ActualWork } from "./actual-work";
import type { CrewCell, CrewDay, CrewPerson } from "./crew-board-data";
import { projectColor } from "./crew-colors";

/**
 * What one box on the crew board says: each job once, in plain words.
 *
 * The same job can sit on a day twice underneath (the weekly plan and what was
 * confirmed later). People only need to see it once. Once a day has hours on
 * it, the box shows where the person really was, not where the plan had them.
 */
export type ChipState = "confirmed" | "open" | "here" | "worked" | "missed";

export interface DayChip {
  key: string;
  projectId: string | null;
  projectName: string;
  color: string;
  task: string;
  state: ChipState;
  /** What to drag, copy or open. Null when there are hours but no plan. */
  cell: CrewCell | null;
  members: CrewCell[];
  /** They were on this job without a plan for it. */
  offPlan: boolean;
}

const FILLER = new Set(
  "mon tue tues wed thu thur thurs fri sat sun monday tuesday wednesday thursday friday saturday sunday midweek tbd and or to the half full day days week am pm guy guys crew whiteboard with".split(" "),
);

/** Only names and days, so it says nothing the row and column don't already say. */
function onlyNames(text: string, names: Set<string>): boolean {
  const words = text.toLowerCase().replace(/['’]s\b/g, "").split(/[^a-z0-9.'’]+/).map((w) => w.replace(/\.$/, "")).filter(Boolean);
  return words.length > 0 && words.every((w) => FILLER.has(w) || names.has(w) || w.length === 1);
}

const upper = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** "Demo: Dylan, Angel + Jonathan, Mon + Tue" is "Demo". "Wayne + John D., Mon to Fri" is nothing. */
export function plainTask(name: string, projectName: string, names: Set<string>): string {
  let s = name.trim();
  if (!s || s === projectName || /^week of\b.*\bplan\b/i.test(s)) return "";
  let note = "";
  const paren = s.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
  if (paren) {
    s = paren[1].trim();
    if (!onlyNames(paren[2], names)) note = paren[2].trim();
  }
  const colon = s.indexOf(":");
  if (colon > 0 && onlyNames(s.slice(colon + 1), names) && !/\d$/.test(s.slice(0, colon))) s = s.slice(0, colon).trim();
  if (onlyNames(s, names)) return upper(note);
  const parts = s.split(/,\s+/);
  while (parts.length > 1 && onlyNames(parts[parts.length - 1], names)) parts.pop();
  s = parts.join(", ");
  return upper(note ? `${s} (${note})` : s);
}

export function dayChips(
  cells: CrewCell[],
  actual: ActualWork[],
  day: Pick<CrewDay, "isToday" | "isPast">,
  person: Pick<CrewPerson, "kind">,
  names: Set<string>,
): DayChip[] {
  const groups = new Map<string, CrewCell[]>();
  for (const c of cells) {
    const key = c.projectId ?? c.phaseId;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const real = new Map<string, ActualWork[]>();
  if (day.isPast || day.isToday) for (const a of actual) real.set(a.projectId, [...(real.get(a.projectId) ?? []), a]);
  const realState = (list: ActualWork[]): ChipState =>
    day.isToday && (person.kind === "sub" || list.some((a) => a.clockedIn)) ? "here" : "worked";

  const chips: DayChip[] = [];
  for (const [key, members] of groups) {
    const worked = real.get(key);
    // They were somewhere else that day: show where they were.
    if (day.isPast && real.size && !worked) continue;
    // The confirmed one speaks for the day, and one that can be moved beats one that can't.
    const ranked = [...members].sort(
      (a, b) => Number(b.confirmed) - Number(a.confirmed) || Number(b.source === "board") - Number(a.source === "board"),
    );
    const lead = ranked.find((c) => c.source === "board") ?? ranked[0];
    const task = ranked.map((c) => plainTask(c.name, c.projectName, names)).find(Boolean) ?? "";
    chips.push({
      key,
      projectId: lead.projectId,
      projectName: lead.projectName,
      color: lead.color,
      task,
      state: worked ? realState(worked) : day.isPast ? "missed" : ranked[0].confirmed ? "confirmed" : "open",
      cell: lead,
      members,
      offPlan: false,
    });
  }
  for (const [projectId, list] of real) {
    if (groups.has(projectId)) continue;
    const task = list.map((a) => a.task).find((t) => t && !/not linked/i.test(t)) ?? "";
    chips.push({
      key: projectId, projectId, projectName: list[0].projectName, color: projectColor(projectId),
      task, state: realState(list), cell: null, members: [], offPlan: true,
    });
  }
  const order: ChipState[] = ["here", "worked", "confirmed", "open", "missed"];
  return chips.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
}

const GENERIC = /^(project|renovations?|remodel|residence|reno|additions?|kitchen|bath|bathrooms?|baths|master|attic|basement|mudroom|house|garage|porch|deck|roof|windows|siding|jack-and-jill|home|new|whole|first|second|front|back|rear)$/i;

/**
 * The name the office says out loud: "Breen", not "Breen Addition". When two
 * open jobs share a name, both keep the rest so they can be told apart. The
 * street address never helps in a small box.
 */
export function jobLabels(projects: { id: string; name: string }[]): Map<string, string> {
  const cut = (n: string) => n.split(/\s+[\u2014\u2013-]\s+/)[0].trim() || n;
  const first = (n: string) => n.split(/\s+/)[0].toLowerCase();
  const seen = new Map<string, number>();
  for (const p of projects) seen.set(first(p.name), (seen.get(first(p.name)) ?? 0) + 1);
  return new Map(projects.map((p) => {
    const name = cut(p.name), [a, b] = name.split(/\s+/);
    return [p.id, b && GENERIC.test(b) && a.length > 2 && !GENERIC.test(a) && seen.get(first(p.name)) === 1 ? a : name];
  }));
}
