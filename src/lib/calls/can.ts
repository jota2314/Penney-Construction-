import "server-only";
import { JORGE_EMAILS } from "@/lib/auth/role-access";
import { shortJobName } from "@/lib/subs/sub-digest";
import type { planContext } from "@/lib/tomorrow/propose";
import type { CallRow } from "./log";
import type { Reach } from "./look";
import { noteLine, type CanDo } from "./talk";

/** Jorge, Ryan, Milton and Howie. They can tell him what to do (Jorge, 12/31). */
const BOSS_EMAILS = [...JORGE_EMAILS, "rpenney@penneyconstructioninc.com", "manderson@penneyconstructioninc.com", "hclick@penneyconstructioninc.com"];
export const isBoss = (p: Pick<Reach, "email">) => !!p.email && BOSS_EMAILS.includes(p.email.trim().toLowerCase());
/** The admin people who may ask him anything about a job (Jorge, 12/31: "even Luis"). */
export const OFFICE_EMAILS = ["lrueda@penneyconstructioninc.com", "nsmith@penneyconstructioninc.com", "spenney@penneyconstructioninc.com"];
export const isOffice = (p: Pick<Reach, "email">) => !!p.email && OFFICE_EMAILS.includes(p.email.trim().toLowerCase());
export const isHim = (p: Pick<Reach, "email">) => !!p.email && JORGE_EMAILS.includes(p.email.trim().toLowerCase());

export function canDo(ctx: Awaited<ReturnType<typeof planContext>>, people: Reach[], who: Reach, sure: boolean, mayText?: Set<string>): CanDo {
  const pmName = new Map(people.flatMap((p) => (p.profileId ? [[p.profileId, p.name] as const] : [])));
  let n = 0;
  return {
    name: who.name.split(/\s+/)[0], profileId: who.profileId, sure,
    people: people.filter((p) => p.key !== who.key).map((p) => ({ code: p.code, key: p.key, name: p.label, what: p.role === "pm" ? "runs jobs" : p.role, phone: !!p.phone, email: !!p.email, ...(mayText?.has(p.key) ? { text: true } : {}) })),
    jobs: ctx.jobs.map((j) => ({ code: j.ref, projectId: j.p.id as string, job: shortJobName(j.p.name), pm: !j.p.assigned_pm ? "nobody yet" : j.p.assigned_pm === who.profileId ? `${who.name} (this person)` : pmName.get(j.p.assigned_pm as string) ?? "somebody not on the list" })),
    rows: ctx.jobs.flatMap((j) => j.rows.map((r) => {
      const names = [...(r.assigned_employee_ids ?? []).map((x) => ctx.person("employee", x)), ...(r.assigned_sub_ids ?? []).map((x) => ctx.person("sub", x))].flatMap((p) => (p ? [p.name] : []));
      return {
        // Only the day by day lines can be changed by phone. Inspections and long plan steps have their own rules.
        code: r.phase_scope === "daily" ? `R${++n}` : "", id: r.id, projectId: j.p.id as string, start: r.start_date, end: r.end_date ?? r.start_date,
        text: `${r.name}${names.length ? ` (${names.join(", ")})` : ""}${r.is_confirmed ? "" : ", not confirmed"}`,
      };
    })),
  };
}

/** What came of the calls this person had him make today. */
export function cameOf(rows: CallRow[], key: string): string[] {
  const mine = new Set(rows.filter((r) => r.person_key === key).map((r) => r.id));
  return rows.filter((r) => r.slot.startsWith("ask-") && mine.has(r.slot.slice(4, 40))).slice(0, 8).map(cameLine);
}
export const cameLine = (r: CallRow) =>
    `${r.person_name}: ${r.status === "no_answer" || r.outcome === "voicemail" ? "did not pick up" : r.outcome ?? r.status}${(r.notes ?? []).map((n) => `\n  ${n.job} ${noteLine(n, r.person_name, "")}`).join("")}`;
