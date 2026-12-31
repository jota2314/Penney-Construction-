import "server-only";
import { addDays, etDate, etStartOfDay, etTimeLabel } from "@/lib/sub-portal/et-day";
import type { createAdminClient } from "@/lib/supabase/admin";
import { isText } from "./text-talk";
import { noteLine, type CallItem, type CallNote, type CallRole, type CanDo, type Order, type Turn } from "./talk";

type Admin = ReturnType<typeof createAdminClient>;

export interface CallRow {
  id: string; created_at: string; updated_at: string; slot: string; person_key: string; person_name: string; role: CallRole;
  work_date: string; why: string; items: CallItem[]; brief: string;
  /** texted: we sent a text and wait for the answer. */
  status: "planned" | "calling" | "talking" | "texted" | "done" | "no_answer" | "failed";
  outcome: string | null; call_sid: string | null; notes: CallNote[]; transcript: Turn[]; detail: string | null;
  can_do: CanDo | null; orders: Order[];
}

export async function recentCalls(admin: Admin, today: string, days: number): Promise<CallRow[]> {
  const { data, error } = await admin.from("schedule_calls").select("*")
    .gte("created_at", etStartOfDay(addDays(today, -days)).toISOString()).order("created_at", { ascending: false }).limit(300);
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as CallRow[];
}

/** What people said on the phone, as evidence for the plan: by job, and the rest. */
export function callEvidence(rows: CallRow[]): { byProject: Map<string, string[]>; other: string[] } {
  const byProject = new Map<string, string[]>(), other: string[] = [];
  const add = (id: string | null, line: string) => (id ? void byProject.set(id, [...(byProject.get(id) ?? []), line]) : void other.push(line));
  for (const r of [...rows].reverse()) {
    // Anybody can call and say anything. A number we don't know is for the page, not for the plan.
    if (r.person_key.startsWith("unknown:") || r.person_key === "voice-test") continue;
    const when = `${etDate(r.created_at)} ${etTimeLabel(r.created_at)}`;
    const who = r.role === "sub" ? r.person_name : `${r.person_name} (Penney)`;
    for (const n of r.notes ?? []) add(n.projectId, noteLine(n, who, when, isText(r.slot) ? "text" : "phone call"));
    // A board change they ordered on the phone. The board shows it too, this says who wanted it.
    for (const x of r.orders ?? []) if (x.status === "done" && x.projectId && ["add", "move", "take_off"].includes(x.kind)) add(x.projectId, `- ${when} ${who} ordered this on the phone and it is on the board: ${x.result.replace(/^Done\. /, "")}`);
    // A call that broke off may have said more than got written down.
    if ((r.outcome === "hung_up" || r.outcome === "failed") && r.transcript?.some((t) => t.by === "person")) {
      const said = r.transcript.map((t) => `${t.by === "agent" ? "Agent" : r.person_name}: ${t.text}`).join(" / ").slice(-1200);
      add(r.items.length === 1 ? r.items[0].projectId : null, `- ${when} phone call with ${who} broke off before the plan was read back: ${said}`);
    }
  }
  return { byProject, other };
}
