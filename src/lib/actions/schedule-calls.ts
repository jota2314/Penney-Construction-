"use server";

import { revalidatePath } from "next/cache";
import { getUser } from "@/lib/auth/get-user";
import { isJorge } from "@/lib/auth/role-access";
import { recentCalls, type CallRow } from "@/lib/calls/log";
import { callMode, callVoice, closeOldCalls, jorgePhone, lookAndCall, nextRound, reachable, MODE_KEY, type CallMode, type LookResult } from "@/lib/calls/look";
import { isHim } from "@/lib/calls/can";
import { keyword, SCRIPT_VERSION } from "@/lib/calls/text-talk";
import { textsApproved, textsOn, TEXTS_KEY } from "@/lib/calls/texts";
import { briefTry } from "@/lib/calls/talk";
import { VOICE_KEY, VOICES } from "@/lib/calls/voices";
import { phoneMissing, placeCall, usPhone } from "@/lib/calls/twilio";
import { etTimeLabel, todayET } from "@/lib/sub-portal/et-day";
import { planContext } from "@/lib/tomorrow/propose";
import { workDateAfter } from "@/lib/tomorrow/run";
import { createAdminClient } from "@/lib/supabase/admin";

export type CallView = Pick<CallRow, "id" | "created_at" | "person_key" | "role" | "person_name" | "why" | "status" | "outcome" | "items" | "notes" | "transcript" | "detail"> & { orders?: { id: string; text: string; bad: boolean }[] };
export interface CallsData { mode: CallMode; voice: string; texts: { approved: boolean; on: boolean }; missing: string[]; phoneEnd: string | null; today: string; next: { date: string; hour: number }; calls: CallView[] }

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
    mode, voice, today: todayET(), next: nextRound(), missing: phoneMissing(), texts: { approved: textsApproved(), on: await textsOn(admin) }, phoneEnd: jorgePhone(profiles.data ?? [])?.slice(-4) ?? null,
    calls: rows.slice(0, 40).map(({ id, created_at, person_key, role, person_name, why, status, outcome, items, notes, transcript, detail, orders }) =>
      ({ id, created_at, person_key, role, person_name, why, status, outcome, items, notes, transcript, detail,
        orders: (orders ?? []).map((o) => ({ id: o.id, bad: o.status === "failed", text: o.kind === "call" || o.kind === "email" || o.kind === "text" ? `${{ call: "Call", email: "Email", text: "Text" }[o.kind]}${o.job ? ` about ${o.job}` : ""}: ${o.text} (${o.result || "when the call ends"})` : o.result || `${o.job}: waiting` })) })),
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

export async function setTexts(on: boolean): Promise<{ error: string | null }> {
  if (!(await jorge())) return { error: "Not allowed" };
  if (on && !textsApproved()) return { error: "The phone companies have not approved our texts yet." };
  const { error } = await createAdminClient().from("app_settings").upsert({ key: TEXTS_KEY, value: on ? "on" : "off" }, { onConflict: "key" });
  if (error) return { error: error.message };
  revalidatePath("/board/calls");
  return { error: null };
}

export interface TextPerson { key: string; name: string; label: string; phone: string; answer: "yes" | "no" | "stop" | null; on: string | null }
/** Everybody he can phone, and what they answered about texts on that number. Nobody is a yes until they said it. */
export async function getTextPeople(): Promise<{ error: string | null; people: TextPerson[] }> {
  if (!(await jorge())) return { error: "Not allowed", people: [] };
  const admin = createAdminClient(), today = todayET();
  try {
    const people = (await reachable(admin, await planContext(admin, { today, workDate: workDateAfter(today) }))).filter((p) => p.phone);
    const { data, error } = await admin.from("schedule_text_consents").select("person_key, phone, answer, asked_on, created_at").in("phone", people.map((p) => p.phone!)).order("created_at", { ascending: false }).limit(1000);
    if (error) throw new Error(error.message);
    return { error: null, people: people.map((p) => {
      const last = (data ?? []).find((c) => c.phone === p.phone), mine = last && (last.person_key === p.key || last.answer === "stop") ? last : null;
      return { key: p.key, name: p.name, label: isHim(p) ? "Jorge" : p.label, phone: p.phone!, answer: (mine?.answer as TextPerson["answer"]) ?? null, on: (mine?.asked_on as string) ?? null };
    }).sort((a, b) => a.label.localeCompare(b.label)) };
  } catch (e) {
    console.error("[texts] could not list people", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return { error: "Could not load the list. The table for text answers may not be set up yet.", people: [] };
  }
}

/** Writes down an answer somebody really gave. It asks for their words so a yes can't be saved with one tap. */
export async function saveTextAnswer(a: { key: string; phone: string; answer: "yes" | "no" | "stop"; how: "in_person" | "phone"; askedOn: string; askedBy: string; words: string; language: string; readScript: boolean }): Promise<{ error: string | null }> {
  const me = await jorge();
  if (!me) return { error: "Not allowed" };
  const words = a.words.trim().slice(0, 300), askedBy = a.askedBy.trim().slice(0, 80), today = todayET();
  if (!["yes", "no", "stop"].includes(a.answer) || !["in_person", "phone"].includes(a.how)) return { error: "Pick their answer and how you asked." };
  if (!askedBy) return { error: "Who asked them?" };
  if (!words) return { error: "Write down what they said." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.askedOn) || Number.isNaN(Date.parse(a.askedOn)) || a.askedOn > today) return { error: "Pick the day they were asked." };
  if (a.answer === "yes" && !a.readScript) return { error: "A yes only counts after the whole script was read to them." };
  if (a.answer === "yes" && keyword(words)) return { error: "Those words are not a yes." };
  const admin = createAdminClient();
  const who = (await reachable(admin, await planContext(admin, { today, workDate: workDateAfter(today) }))).find((p) => p.key === a.key);
  if (!who?.phone || who.phone !== a.phone) return { error: "Their number changed. Refresh and check it." };
  if (a.answer === "yes") {
    const { data: last, error } = await admin.from("schedule_text_consents").select("answer, how, asked_on").eq("phone", who.phone).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error) return { error: error.message };
    // An old yes never beats a newer stop.
    if (last?.answer === "stop" && a.askedOn < (last.asked_on as string)) return { error: "They stopped texts after that day. Ask them again first." };
  }
  const { error } = await admin.from("schedule_text_consents").insert({
    person_key: who.key, person_name: who.label, phone: who.phone, answer: a.answer, how: a.how, asked_on: a.askedOn, asked_by: askedBy, words, language: a.language.trim().slice(0, 40) || "English", script: SCRIPT_VERSION, entered_by: me.id,
  });
  if (error) return { error: error.message };
  revalidatePath("/board/calls");
  return { error: null };
}
