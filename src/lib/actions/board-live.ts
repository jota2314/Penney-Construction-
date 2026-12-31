"use server";

import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/auth/get-user";
import { canViewJobBoard } from "@/lib/auth/role-access";
import { easternToday } from "@/lib/board/board-data";

/**
 * A short mark that changes when anything the Job Board shows changes: the
 * schedule, the clock-ins, sub check-ins or the jobs. The board asks every few
 * seconds and only loads again when the mark is different.
 */
export async function getBoardStamp(): Promise<string | null> {
  const user = await getUser();
  if (!user || !canViewJobBoard({ role: user.profile?.role, email: user.profile?.email ?? user.email })) return null;
  const db = await createClient();
  const today = easternToday();
  const latest = (table: "schedule_phases" | "daily_logs" | "projects") =>
    db.from(table).select("updated_at", { count: "exact" }).order("updated_at", { ascending: false, nullsFirst: false }).limit(1);
  const res = await Promise.all([
    latest("schedule_phases"),
    latest("daily_logs"),
    latest("projects"),
    db.from("sub_site_visits").select("first_seen_at, posts, photos", { count: "exact" }).eq("visit_date", today),
  ]);
  // The visits read is open to fewer people; the rest has to work.
  if (res.slice(0, 3).some((r) => r.error)) return null;
  return [today, ...res.map((r) => `${r.count ?? 0}:${JSON.stringify(r.data ?? "")}`)].join("|");
}
