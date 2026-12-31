"use server";

import { revalidatePath } from "next/cache";
import { getUser } from "@/lib/auth/get-user";
import { isJorge } from "@/lib/auth/role-access";
import { recentCalls, type CallRow } from "@/lib/calls/log";
import { callMode, closeOldCalls, jorgePhone, lookAndCall, nextRound, MODE_KEY, type CallMode, type LookResult } from "@/lib/calls/look";
import { phoneMissing, usPhone } from "@/lib/calls/twilio";
import { todayET } from "@/lib/sub-portal/et-day";
import { createAdminClient } from "@/lib/supabase/admin";

export type CallView = Pick<CallRow, "id" | "created_at" | "person_key" | "role" | "person_name" | "why" | "status" | "outcome" | "items" | "notes" | "transcript" | "detail">;
export interface CallsData { mode: CallMode; missing: string[]; phoneEnd: string | null; today: string; next: { date: string; hour: number }; calls: CallView[] }

async function jorge() {
  const user = await getUser();
  // The real signed-in person, never one he is viewing as.
  return user && isJorge(user.email) ? user : null;
}

export async function getScheduleCalls(): Promise<CallsData | null> {
  if (!(await jorge())) return null;
  const admin = createAdminClient();
  const [mode, rows, profiles] = await Promise.all([
    callMode(admin), recentCalls(admin, todayET(), 7), admin.from("profiles").select("email, phone"),
  ]);
  if (profiles.error) throw new Error(profiles.error.message);
  if (!phoneMissing().length) await closeOldCalls(admin, rows);
  return {
    mode, today: todayET(), next: nextRound(), missing: phoneMissing(), phoneEnd: jorgePhone(profiles.data ?? [])?.slice(-4) ?? null,
    calls: rows.slice(0, 40).map(({ id, created_at, person_key, role, person_name, why, status, outcome, items, notes, transcript, detail }) =>
      ({ id, created_at, person_key, role, person_name, why, status, outcome, items, notes, transcript, detail })),
  };
}

export async function saveMyCell(raw: string): Promise<{ error: string | null }> {
  const me = await jorge();
  if (!me) return { error: "Not allowed" };
  const phone = usPhone(raw);
  if (!phone) return { error: "Type a US cell number with area code." };
  const { data, error } = await createAdminClient().from("profiles").update({ phone }).eq("id", me.id).select("id");
  if (error || !data?.length) return { error: error?.message ?? "Could not save it." };
  revalidatePath("/board/calls");
  return { error: null };
}

export async function setCallMode(mode: CallMode): Promise<{ error: string | null }> {
  if (!(await jorge())) return { error: "Not allowed" };
  if (!["off", "jorge", "team"].includes(mode)) return { error: "Pick one of the three." };
  const { error } = await createAdminClient().from("app_settings").upsert({ key: MODE_KEY, value: mode }, { onConflict: "key" });
  if (error) return { error: error.message };
  revalidatePath("/board/calls");
  return { error: null };
}

export async function lookNow(): Promise<{ error: string | null; result?: LookResult }> {
  if (!(await jorge())) return { error: "Not allowed" };
  try {
    const result = await lookAndCall(createAdminClient(), { now: true });
    revalidatePath("/board/calls");
    return { error: null, result };
  } catch (e) {
    console.error("[calls] look failed", e instanceof Error ? e.message.slice(0, 300) : "unknown");
    return { error: "It could not finish looking at the jobs. Try once more." };
  }
}
