import { SECTION_ORDER } from "./starter-choices";

// Pre-construction picks, shared by the client portal, the office's Portal tab
// and the estimate page.

/** The parts of a client_selections row that say whether it's been answered. */
export interface PickState {
  status: string;
  help_requested_at?: string | null;
}

/** Picked an option (or typed their own), or asked us to recommend one. */
export const isAnswered = (p: PickState) => p.status === "selected" || !!p.help_requested_at;

export const answeredCount = (rows: PickState[]) => rows.filter(isAnswered).length;

/** Rows grouped by section: the standard order first, then any custom ones. */
export function bySection<T extends { section?: string | null }>(rows: T[]): { name: string; rows: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const r of rows) {
    const name = r.section || "Other";
    groups.set(name, [...(groups.get(name) ?? []), r]);
  }
  const rank = (n: string) => { const i = SECTION_ORDER.indexOf(n); return i < 0 ? SECTION_ORDER.length : i; };
  return [...groups.entries()]
    .map(([name, list]) => ({ name, rows: list }))
    .sort((a, b) => rank(a.name) - rank(b.name));
}
