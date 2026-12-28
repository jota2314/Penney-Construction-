/** "Weidlein Bathroom — 7 Hamilton St" → "Weidlein Bathroom". */
export function shortCrewJob(name: string): string {
  return name.split(/\s+[—–-]\s+|\s*\(/)[0]?.trim() || name;
}

/** One row per job. A row for just that day beats a long plan step covering it. */
export function tomorrowForCrew<T extends { project_id: string; start_date: string; end_date: string }>(phases: T[]): T[] {
  const best = new Map<string, T>();
  const oneDay = (p: T) => p.start_date === p.end_date;
  for (const p of phases) {
    const have = best.get(p.project_id);
    if (!have || (oneDay(p) && !oneDay(have))) best.set(p.project_id, p);
  }
  return [...best.values()];
}
