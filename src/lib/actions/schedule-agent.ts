"use server";

import { getUser } from "@/lib/auth/get-user";
import type { CallView } from "@/lib/actions/schedule-calls";
import { canViewJobBoard, isJorge } from "@/lib/auth/role-access";
import { recentCalls } from "@/lib/calls/log";
import { callMode, LOOKING_KEY, nextRound, type CallMode } from "@/lib/calls/look";
import type { CallNote } from "@/lib/calls/talk";
import { addDays, etDate, etTimeLabel, todayET, weekdayOf } from "@/lib/sub-portal/et-day";
import { createAdminClient } from "@/lib/supabase/admin";
import type { FinalPlan, Proposal } from "@/lib/tomorrow/plan";

/** What the scheduling agent is doing right now, and what he did. Every line is a real row, nothing is made up for show. */
export interface AgentLive { id: string; name: string; ringing: boolean; calledIn: boolean; projectIds: string[]; jobs: string[] }
export interface AgentDid { id: string; at: string; time: string; kind: "call" | "plan"; projectId: string; job: string; text: string }
export interface AgentNow { mode: CallMode; looking: boolean; live: AgentLive[]; people: CallView[]; did: AgentDid[]; next: { date: string; hour: number }; today: string; boss: boolean }

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const clock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const first = (name: string) => name.replace(/\(.*?\)/g, "").trim().split(/\s+/)[0] || name;
const said = (who: string, n: CallNote) => {
  const day = DAYS[weekdayOf(n.day)], at = n.time ? ` at ${clock(n.time)}` : "";
  if (n.coming === "yes") return `${who} said yes for ${day}${at}`;
  if (n.coming === "no") return `${who} can't do ${day}`;
  if (n.coming === "maybe") return `${who} isn't sure about ${day}${at}`;
  return `${who} gave an update for ${day}`;
};

export async function getAgentNow(): Promise<AgentNow | null> {
  const user = await getUser();
  if (!user || !canViewJobBoard({ role: user.profile?.role, email: user.profile?.email ?? user.email })) return null;
  const admin = createAdminClient(), today = todayET();
  const [mode, rows, looking, plans] = await Promise.all([
    callMode(admin), recentCalls(admin, today, 0).then((all) => all.filter((r) => r.person_key !== "voice-test")),
    admin.from("app_settings").select("value").eq("key", LOOKING_KEY).maybeSingle(),
    // Only what he put on the board himself. A plan a person changed is theirs.
    admin.from("schedule_checkins").select("id, project_id, work_date, status, proposal, final_plan, updated_at, projects(name)")
      .is("answered_by", null).eq("status", "confirmed").gte("work_date", today).lte("work_date", addDays(today, 7)).order("updated_at", { ascending: false }).limit(60),
  ]);
  if (plans.error) throw new Error(plans.error.message);
  const live = rows.filter((r) => (r.status === "calling" || r.status === "talking") && Date.now() - Date.parse(r.updated_at) < 7 * 60_000).map((r): AgentLive => ({
    id: r.id, name: r.person_key.startsWith("unknown:") ? "a new number" : first(r.person_name), ringing: r.status === "calling", calledIn: r.slot.startsWith("in-"),
    // Somebody calling in could want any job, so he stays at his desk for that.
    projectIds: r.slot.startsWith("in-") ? [] : r.items.map((i) => i.projectId), jobs: r.slot.startsWith("in-") ? [] : r.items.map((i) => i.job),
  }));
  const stamp = (at: string) => (etDate(at) === today ? "" : `${DAYS[weekdayOf(etDate(at) ?? today)]} `) + etTimeLabel(at);
  // Each person once, by the newest call. What was said stays on Jorge's page.
  const people = rows.filter((r, i) => r.outcome !== "emailed" && rows.findIndex((x) => x.person_key === r.person_key) === i).slice(0, 8).map((r): CallView => ({
    id: r.id, created_at: r.created_at, person_key: r.id, role: r.role, person_name: r.person_key.startsWith("unknown:") ? "New number" : first(r.person_name), why: "", status: r.status,
    outcome: r.outcome, items: [], notes: r.notes?.length ? [{ projectId: null, job: "", day: "", coming: "none", time: "", crew: null, work: "", needs: "", words: "" }] : [],
    transcript: r.transcript?.some((t) => t.by === "person") ? [{ by: "person", text: "" }] : [], detail: null,
  }));
  const did: AgentDid[] = rows.flatMap((r) => r.person_key.startsWith("unknown:") ? [] : (r.notes ?? []).flatMap((n, i) => n.projectId ? [{
    id: `${r.id}:${i}:${n.coming}${n.time}`, at: r.updated_at, time: etTimeLabel(r.updated_at), kind: "call" as const, projectId: n.projectId, job: n.job, text: said(first(r.person_name), n),
  }] : []));
  for (const r of rows) for (const x of r.orders ?? []) if (x.status === "done" && x.projectId && ["add", "move", "take_off"].includes(x.kind)) {
    did.push({ id: x.id, at: x.at, time: etTimeLabel(x.at), kind: "plan", projectId: x.projectId, job: x.job, text: `${x.result.replace(/^Done\. /, "").split(". ")[0].replace(/\.$/, "")}, for ${first(r.person_name)}` });
  }
  for (const p of plans.data ?? []) {
    const plan = (p.final_plan ?? p.proposal) as FinalPlan | Proposal | null;
    const names = (plan?.people ?? []).map((x) => first(x.name));
    if (!plan || (!names.length && !plan.work)) continue;
    did.push({
      id: `${p.id}:${p.updated_at}`, at: p.updated_at as string, time: stamp(p.updated_at as string), kind: "plan", projectId: p.project_id as string,
      job: (p.projects as unknown as { name: string } | null)?.name ?? "Job",
      text: names.length ? `Put ${names.join(", ")} here for ${DAYS[weekdayOf(p.work_date as string)]}` : `Set ${DAYS[weekdayOf(p.work_date as string)]}: ${plan.work.slice(0, 60)}`,
    });
  }
  const since = Date.parse(looking.data?.value ?? "");
  return {
    mode, live, people, today, next: nextRound(), boss: isJorge(user.email) && !user.isImpersonating,
    looking: Number.isFinite(since) && Date.now() - since < 4 * 60_000,
    did: did.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40),
  };
}
