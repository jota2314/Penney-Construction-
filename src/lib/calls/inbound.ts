import "server-only";
import { coversDay } from "@/lib/sub-portal/et-day";
import { addDays, etTimeLabel, todayET } from "@/lib/sub-portal/et-day";
import { shortJobName } from "@/lib/subs/sub-digest";
import type { createAdminClient } from "@/lib/supabase/admin";
import { planContext } from "@/lib/tomorrow/propose";
import { workDateAfter } from "@/lib/tomorrow/run";
import { recentCalls } from "./log";
import { callMode, callVoice, officePeople, reachable, type Reach } from "./look";
import { askedSub } from "./sub-calls";
import { canText } from "./texts";
import { cameOf, canDo, isBoss, isOffice } from "./can";
import { briefBoss, briefIn, type CallItem } from "./talk";
import { listenFor } from "./main-words";
import { callXml, sayXml, usPhone } from "./twilio";

type Admin = ReturnType<typeof createAdminClient>;
/** Jorge hit the old limit of 12 on 12/31 and Max would not talk to him. Our own people call all day; the big number only stops a phone stuck on redial. */
export const callsADay = (who: Reach | null, vouched: boolean) => !who ? 3 : vouched && (isBoss(who) || isOffice(who)) ? 200 : 12;
const ALL_UNKNOWN_A_DAY = 25, DAYS_AHEAD = 10, JOBS = 14;

/** The jobs this person may hear about, with what the board says on them. */
export function mayHear(ctx: Awaited<ReturnType<typeof planContext>>, who: Reach, today: string, workDate: string): CallItem[] {
  const id = who.key.split(":")[1], until = addDays(today, DAYS_AHEAD);
  return ctx.jobs.flatMap((j) => {
    const coming = j.rows.filter((r) => (r.end_date ?? r.start_date ?? "") >= today && (r.start_date ?? "") <= until);
    // A sub or a crew member hears about the days he is on himself. The people who run jobs hear the whole job.
    const mine = who.role === "sub" ? coming.filter((r) => (r.assigned_sub_ids ?? []).includes(id))
      : who.role === "crew" ? coming.filter((r) => (r.assigned_employee_ids ?? []).includes(id)) : coming;
    if (!mine.length || (who.role === "pm" && j.p.assigned_pm !== who.profileId && !coming.some((r) => (r.assigned_employee_ids ?? []).includes(id)))) return [];
    const runs = who.role === "pm" || who.role === "office";
    const plan = mine.slice(0, 8).map((r) => {
      const names = runs ? [
        ...(r.assigned_employee_ids ?? []).map((x) => ctx.person("employee", x)), ...(r.assigned_sub_ids ?? []).map((x) => ctx.person("sub", x)),
      ].flatMap((p) => (p ? [p.name] : [])) : [];
      const dates = r.end_date && r.end_date !== r.start_date ? `${r.start_date} to ${r.end_date}` : r.start_date;
      return `${dates}: ${r.name}${names.length ? ` (${names.join(", ")})` : ""}${r.is_confirmed ? ", confirmed" : ", not confirmed"}`;
    });
    return [{ item: { code: j.ref, projectId: j.p.id as string, job: shortJobName(j.p.name), ask: plan.join("; "), options: "" }, soon: mine.some((r) => coversDay(r.start_date, r.end_date, workDate)) }];
  }).sort((a, b) => Number(b.soon) - Number(a.soon)).slice(0, JOBS).map((x) => x.item);
}

/** Somebody dialed the company number. Work out who it is, what they may hear, and put the agent on. */
export async function takeInbound(admin: Admin, from: string, sid: string, vouched = false): Promise<string> {
  const mode = await callMode(admin);
  if (mode === "off") return sayXml("Hi, this is the scheduling line at Penney Construction. It is off right now.");
  const at = new Date(), today = todayET(at), workDate = workDateAfter(today), phone = usPhone(from);
  const [ctx, rows] = await Promise.all([planContext(admin, { today, workDate }), recentCalls(admin, today, 0)]);
  const [people, office_] = await Promise.all([reachable(admin, ctx), officePeople(admin)]);
  const who = phone ? people.find((p) => p.phone === phone) ?? office_.find((p) => p.phone === phone) ?? (await askedSub(admin, phone).catch(() => null)) : null;
  const key = who?.key ?? `unknown:${phone ?? "hidden"}`;
  const calledIn = rows.filter((r) => r.slot.startsWith("in-"));
  if (calledIn.filter((r) => r.person_key === key).length >= callsADay(who, vouched)
    || (!who && calledIn.filter((r) => r.person_key.startsWith("unknown:")).length >= ALL_UNKNOWN_A_DAY)) {
    return sayXml("Hi, this is the scheduling line at Penney Construction. We already talked a few times today. Please try again tomorrow.");
  }

  const items: CallItem[] = who ? mayHear(ctx, who, today, workDate) : [];

  // Calling back after we rang them: we still need what that call was for.
  const last = who ? rows.find((r) => r.person_key === key && !r.slot.startsWith("in-")) : null;
  const open = last && last.outcome !== "settled" ? last.items : [];
  for (const i of open) if (!items.some((x) => x.projectId === i.projectId)) items.push({ ...i, code: `M${items.length + 1}`, ask: "Nothing more on the board." });
  const missed = open.map((i) => `${i.job}: ${i.ask}${i.options ? ` Ways around it: ${i.options}` : ""}`).join("\n");

  const days: string[] = [];
  for (let d = workDate; days.length < 6; d = workDateAfter(d)) days.push(d);
  const boss = who && isBoss(who) ? canDo(ctx, [...people, ...office_], who, vouched, await canText(admin, people)) : null;
  // Only on a number the phone company vouches for. Otherwise they are a caller like any other.
  const office = who && !boss && vouched && isOffice(who) ? { ...canDo(ctx, [], who, true), rows: [], lookOnly: true } : null;
  const role = who?.role ?? "sub", slot = `in-${sid}`;
  const { data, error } = await admin.from("schedule_calls").insert({
    slot, person_key: key, person_name: who?.name ?? "Somebody new", role, work_date: workDate, call_sid: sid, status: "calling",
    why: who ? "They called him." : `Called from ${phone ?? "a hidden number"}, which is not on file.`, items,
    can_do: boss ?? office,
    brief: [briefIn({ name: who?.name.split(/\s+/)[0] ?? null, role, today, workDate, now: etTimeLabel(at), items, days, missed, noPhone: people.filter((p) => !p.phone && p.role !== "sub").map((p) => p.name), onlyJorge: mode === "jorge" && !boss, boss: !!(boss ?? office) }), boss && briefBoss(boss, { came: cameOf(rows, key) })].filter(Boolean).join("\n\n"),
  }).select("id").single();
  let callId = data?.id as string | undefined;
  if (error) {
    // Twilio asked twice about the same call.
    if (error.code !== "23505") throw new Error(error.message);
    const again = await admin.from("schedule_calls").select("id").eq("slot", slot).eq("person_key", key).maybeSingle();
    callId = again.data?.id as string | undefined;
  }
  if (!callId) throw new Error("No call row");
  return callXml(callId, boss ? listenFor(boss.jobs.map((j) => j.job), boss.people.map((p) => p.name)) : items.map((i) => i.job), await callVoice(admin), !!boss);
}
