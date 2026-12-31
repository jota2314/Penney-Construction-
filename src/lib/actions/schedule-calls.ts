"use server";

import { revalidatePath } from "next/cache";
import { getUser } from "@/lib/auth/get-user";
import { isJorge } from "@/lib/auth/role-access";
import { recentCalls, type CallRow } from "@/lib/calls/log";
import { callMode, callVoice, closeOldCalls, jorgePhone, lookAndCall, nextRound, MODE_KEY, type CallMode, type LookResult } from "@/lib/calls/look";
import { briefTry } from "@/lib/calls/talk";
import { VOICE_KEY, VOICES } from "@/lib/calls/voices";
import { phoneMissing, placeCall, usPhone } from "@/lib/calls/twilio";
import { etTimeLabel, todayET } from "@/lib/sub-portal/et-day";
import { createAdminClient } from "@/lib/supabase/admin";

export type CallView = Pick<CallRow, "id" | "created_at" | "person_key" | "role" | "person_name" | "why" | "status" | "outcome" | "items" | "notes" | "transcript" | "detail"> & { orders?: { id: string; text: string; bad: boolean }[] };
export interface CallsData { mode: CallMode; voice: string; missing: string[]; phoneEnd: string | null; today: string; next: { date: string; hour: number }; calls: CallView[] }

async function jorge() {
  const user = await getUser();
  // The real signed-in person, never one he is viewing as.
  return user && isJorge(user.email) ? user : null;
}

export async function getScheduleCalls(): Promise<CallsData | null> {
  if (!(await jorge())) return null;
  const admin = createAdminClient();
  const [mode, voice, rows, profiles] = await Promise.all([
    callMode(admin), callVoice(admin), recentCalls(admin, todayET(), 7), admin.from("profiles").select("email, phone"),
  ]);
  if (profiles.error) throw new Error(profiles.error.message);
  if (!phoneMissing().length) await closeOldCalls(admin, rows);
  return {
    mode, voice, today: todayET(), next: nextRound(), missing: phoneMissing(), phoneEnd: jorgePhone(profiles.data ?? [])?.slice(-4) ?? null,
    calls: rows.slice(0, 40).map(({ id, created_at, person_key, role, person_name, why, status, outcome, items, notes, transcript, detail, orders }) =>
      ({ id, created_at, person_key, role, person_name, why, status, outcome, items, notes, transcript, detail,
        orders: (orders ?? []).map((o) => ({ id: o.id, bad: o.status === "failed", text: o.kind === "call" || o.kind === "email" ? `${o.kind === "call" ? "Call" : "Email"}${o.job ? ` about ${o.job}` : ""}: ${o.text} (${o.result || "when the call ends"})` : o.result || `${o.job}: waiting` })) })),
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

export async function pickVoice(id: string): Promise<{ error: string | null }> {
  if (!(await jorge())) return { error: "Not allowed" };
  if (!VOICES.some((v) => v.id === id)) return { error: "Pick one from the list." };
  const { error } = await createAdminClient().from("app_settings").upsert({ key: VOICE_KEY, value: id }, { onConflict: "key" });
  if (error) return { error: error.message };
  revalidatePath("/board/calls");
  return { error: null };
}

/** Rings Jorge's own phone, nobody else's, so he can talk to a voice before the crew hears it. */
export async function hearVoice(id: string): Promise<{ error: string | null }> {
  if (!(await jorge())) return { error: "Not allowed" };
  const voice = VOICES.find((v) => v.id === id), admin = createAdminClient(), now = new Date();
  if (!voice) return { error: "Pick one from the list." };
  const { data: profiles, error: e } = await admin.from("profiles").select("email, phone");
  const phone = jorgePhone(profiles ?? []);
  if (e || !phone) return { error: e?.message ?? "Put your cell number in first." };
  const { data, error } = await admin.from("schedule_calls").insert({
    slot: `voice-${now.toISOString().slice(0, 16)}`, person_key: "voice-test", person_name: "Jorge", role: "office", work_date: todayET(now),
    why: `Trying the voice ${voice.name}. Nothing from this call goes on the schedule.`, brief: briefTry("Jorge", etTimeLabel(now)), status: "calling",
  }).select("id").single();
  if (error) return { error: error.code === "23505" ? "Give it a minute between voices." : error.message };
  try {
    const sid = await placeCall(phone, data.id as string, [], voice.id);
    await admin.from("schedule_calls").update({ call_sid: sid }).eq("id", data.id);
  } catch (err) {
    const detail = err instanceof Error ? err.message.slice(0, 200) : "unknown";
    await admin.from("schedule_calls").update({ status: "failed", detail, updated_at: new Date().toISOString() }).eq("id", data.id);
    return { error: `Could not call you: ${detail}` };
  }
  revalidatePath("/board/calls");
  return { error: null };
}
