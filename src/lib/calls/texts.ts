import "server-only";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { getAnthropicClient, logAiUsage } from "@/lib/ai/claude";
import { addDays, etTimeLabel, todayET } from "@/lib/sub-portal/et-day";
import type { createAdminClient } from "@/lib/supabase/admin";
import { planContext } from "@/lib/tomorrow/propose";
import { workDateAfter } from "@/lib/tomorrow/run";
import { pokeBoard } from "./board";
import { isBoss, isHim } from "./can";
import { mayHear } from "./inbound";
import { recentCalls, type CallRow } from "./log";
import { callMode, reachable, type Reach } from "./look";
import { addNote, checkNote, someoneHurt, type CallItem, type CallNote, type Turn } from "./talk";
import { agreed, askText, briefText, HURT_TEXT, isText, keyword, MOST_A_WEEK, plainText, REPLIES_A_DAY, SCRIPT_VERSION, TEXTER, tidyNote, WELCOME, type Consent } from "./text-talk";
import { OPTED_OUT, placeText } from "./twilio";

type Admin = ReturnType<typeof createAdminClient>;
export const TEXTS_KEY = "schedule_texts";
const MODEL = "claude-sonnet-5-6";
/** A thread is picked up again for this long. After that a text starts a new one. */
const THREAD_MS = 3 * 86_400_000;

/**
 * Two locks, both shut unless somebody opens them. The first is set in Vercel once the phone companies approved
 * Penney's texts. The second is the switch on the calls page.
 */
export const textsApproved = () => process.env.SCHEDULE_TEXTS_APPROVED === "yes";
export async function textsOn(admin: Admin): Promise<boolean> {
  if (!textsApproved()) return false;
  const { data, error } = await admin.from("app_settings").select("value").eq("key", TEXTS_KEY).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.value === "on";
}

async function consents(admin: Admin, phones: string[]): Promise<Consent[]> {
  if (!phones.length) return [];
  const { data, error } = await admin.from("schedule_text_consents").select("person_key, phone, answer, created_at").in("phone", phones).order("created_at", { ascending: false }).limit(1000);
  if (error) throw new Error(error.message);
  return (data ?? []) as Consent[];
}
/** Who said yes to texts on the number we have now. Nobody while texting is off. */
export async function canText(admin: Admin, people: Reach[]): Promise<Set<string>> {
  if (!(await textsOn(admin))) return new Set();
  const rows = await consents(admin, [...new Set(people.flatMap((p) => p.phone ?? []))]);
  return new Set(people.filter((p) => p.phone && agreed(rows, p.key, p.phone)).map((p) => p.key));
}

/** The only way a text leaves. Every check is made again right here, just before it goes. */
export async function sendText(admin: Admin, to: Pick<Reach, "key" | "name" | "phone" | "email">, body: string): Promise<void> {
  if (!(await textsOn(admin))) throw new Error("Texting is off");
  if (process.env.NODE_ENV !== "production") throw new Error("Texts only go out from the live app");
  const mode = await callMode(admin);
  if (mode === "off" || (mode === "jorge" && !isHim(to))) throw new Error("He may only reach Jorge right now");
  if (!to.phone) throw new Error("No number on file");
  const yes = agreed(await consents(admin, [to.phone]), to.key, to.phone);
  if (!yes) throw new Error(`${to.name} has not agreed to texts`);
  const { data: sent, error } = await admin.from("schedule_texts").select("created_at").eq("phone", to.phone).eq("way", "out").neq("status", "failed")
    .gte("created_at", new Date(Math.min(Date.now() - 7 * 86_400_000, Date.parse(yes.created_at))).toISOString()).order("created_at", { ascending: false }).limit(1000);
  if (error) throw new Error(error.message);
  const welcomed = (sent ?? []).some((t) => Date.parse(t.created_at) >= Date.parse(yes.created_at)), week = (sent ?? []).filter((t) => Date.now() - Date.parse(t.created_at) < 7 * 86_400_000).length;
  if (week + (welcomed ? 1 : 2) > MOST_A_WEEK) throw new Error(`${to.name} already got ${week} texts this week`);
  for (const text of welcomed ? [body] : [WELCOME, body]) {
    // Written down first. If it can't be written down it does not go.
    const { data: row, error: e } = await admin.from("schedule_texts").insert({ way: "out", phone: to.phone, person_key: to.key, body: text, status: "sending" }).select("id").single();
    if (e) throw new Error(e.message);
    try {
      const sid = await placeText(to.phone, text);
      await admin.from("schedule_texts").update({ status: "sent", sid, updated_at: new Date().toISOString() }).eq("id", row.id);
    } catch (err) {
      const detail = err instanceof Error ? err.message.slice(0, 200) : "unknown";
      await admin.from("schedule_texts").update({ status: "failed", detail, updated_at: new Date().toISOString() }).eq("id", row.id);
      if (detail.includes(OPTED_OUT)) await stopTexts(admin, to.phone, "Twilio says this number texted STOP");
      throw err;
    }
  }
}

/** Asks by text and keeps it in the same log as the calls, so nobody is asked twice. */
export async function askByText(admin: Admin, who: Reach, o: { slot: string; why: string; workDate: string; items: (CallItem & { question: string })[]; from?: string }): Promise<boolean> {
  const body = askText(who.name, o.items, o.from);
  const { data, error } = await admin.from("schedule_calls").insert({
    slot: o.slot, person_key: who.key, person_name: who.name, role: who.role, work_date: o.workDate, why: o.why.slice(0, 300), items: o.items, status: "texted", transcript: [{ by: "agent", text: body }],
  }).select("id").single();
  // Another run already asked.
  if (error) { if (error.code === "23505") return false; throw new Error(error.message); }
  try { await sendText(admin, who, body); return true; } catch (e) {
    await admin.from("schedule_calls").update({ status: "failed", detail: e instanceof Error ? e.message.slice(0, 200) : "unknown", updated_at: new Date().toISOString() }).eq("id", data.id);
    throw e;
  }
}

async function stopTexts(admin: Admin, phone: string, words: string) {
  const { data: last, error } = await admin.from("schedule_text_consents").select("person_key, person_name, answer").eq("phone", phone).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  if (last?.answer === "stop") return;
  const { error: e } = await admin.from("schedule_text_consents").insert({
    phone, person_key: last?.person_key ?? `unknown:${phone}`, person_name: last?.person_name ?? "Not on the list", answer: "stop", how: "text", asked_on: todayET(), asked_by: "Their own text", words: words.trim().slice(0, 300) || "STOP", script: SCRIPT_VERSION,
  });
  if (e) throw new Error(e.message);
}

/** START only brings back somebody who had said yes and then stopped. From anybody else it is not a yes to our script. */
async function startTexts(admin: Admin, phone: string, words: string) {
  const { data, error } = await admin.from("schedule_text_consents").select("person_key, person_name, answer, language, script").eq("phone", phone).order("created_at", { ascending: false }).limit(50);
  if (error) throw new Error(error.message);
  const yes = (data ?? []).find((c) => c.answer !== "stop");
  if (data?.[0]?.answer !== "stop" || yes?.answer !== "yes") return;
  const { error: e } = await admin.from("schedule_text_consents").insert({
    phone, person_key: yes.person_key, person_name: yes.person_name, answer: "yes", how: "text", asked_on: todayET(), asked_by: "Their own text", words: words.slice(0, 300), language: yes.language, script: yes.script,
  });
  if (e) throw new Error(e.message);
}

/** A text came in. Written down before anything else, and STOP counts even while texting is off. */
export async function takeText(admin: Admin, from: string, sid: string, body: string): Promise<void> {
  const words = body.replace(/\s+/g, " ").trim().slice(0, 1600), key = keyword(words);
  // First, so a stop is kept even when Twilio sends the same text twice.
  if (key === "stop") await stopTexts(admin, from, words);
  if (key === "start") await startTexts(admin, from, words);
  const { error } = await admin.from("schedule_texts").insert({ way: "in", phone: from, body: words || "(no words)", sid, status: key || !words ? "done" : "new" });
  if (error && error.code !== "23505") throw new Error(error.message);
  if (key !== "stop") return;
  const today = todayET(), open = (await recentCalls(admin, today, 3)).filter((r) => r.status === "texted");
  if (!open.length) return;
  const { data } = await admin.from("schedule_texts").select("person_key").eq("phone", from).eq("way", "out").order("created_at", { ascending: false }).limit(1).maybeSingle();
  for (const r of open) if (r.person_key === data?.person_key) await admin.from("schedule_calls").update({ status: "done", outcome: "no_texts", updated_at: new Date().toISOString() }).eq("id", r.id);
}

const replySchema = z.object({
  reply: z.string(), outcome: z.enum(["settled", "open", "partly", "refused", "stop", "wrong_person"]),
  notes: z.array(z.object({ job: z.string(), day: z.string(), coming: z.enum(["yes", "no", "maybe", "none"]), time: z.string(), crew: z.number(), work: z.string(), needs: z.string(), words: z.string() })),
});

/** Reads every text nobody handled yet and answers it. Safe to run twice at once: a text is claimed before it is read. */
export async function answerTexts(admin: Admin): Promise<{ answered: number; failed: number }> {
  const out = { answered: 0, failed: 0 };
  if (!(await textsOn(admin)) || (await callMode(admin)) === "off") return out;
  // One that was claimed and never finished goes back in line.
  const back = await admin.from("schedule_texts").update({ status: "new" }).eq("way", "in").eq("status", "working").lt("tries", 3).lt("updated_at", new Date(Date.now() - 5 * 60_000).toISOString());
  if (back.error) throw new Error(back.error.message);
  const { data, error } = await admin.from("schedule_texts").select("phone").eq("way", "in").eq("status", "new").order("created_at").limit(200);
  if (error) throw new Error(error.message);
  const phones = [...new Set((data ?? []).map((t) => t.phone as string))];
  if (!phones.length) return out;
  const today = todayET(), workDate = workDateAfter(today), ctx = await planContext(admin, { today, workDate }), people = await reachable(admin, ctx);
  for (const phone of phones) {
    const now = new Date().toISOString();
    const { data: mine, error: e } = await admin.from("schedule_texts").update({ status: "working", updated_at: now }).eq("phone", phone).eq("way", "in").eq("status", "new").select("id, body, created_at, tries");
    if (e) throw new Error(e.message);
    if (!mine?.length) continue;
    const ids = mine.map((t) => t.id as string), said = mine.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).map((t) => t.body as string);
    try {
      const who = people.find((p) => p.phone === phone);
      // Kept, but a number we don't know is not answered and never reaches the board.
      if (who) await answerOne(admin, who, said, ids[0], { ctx, today, workDate });
      await admin.from("schedule_texts").update({ status: "done", person_key: who?.key ?? null, updated_at: new Date().toISOString() }).in("id", ids);
      out.answered++;
    } catch (err) {
      const tries = Math.max(...mine.map((t) => t.tries as number)) + 1, detail = err instanceof Error ? err.message.slice(0, 200) : "unknown";
      console.error("[texts] could not answer", { tries, detail });
      await admin.from("schedule_texts").update({ status: tries < 3 ? "new" : "failed", tries, detail, updated_at: new Date().toISOString() }).in("id", ids);
      out.failed++;
    }
  }
  if (out.answered) await pokeBoard();
  return out;
}

async function answerOne(admin: Admin, who: Reach, said: string[], id: string, o: { ctx: Awaited<ReturnType<typeof planContext>>; today: string; workDate: string }) {
  const { ctx, today, workDate } = o, rows = await recentCalls(admin, today, 3);
  let thread: CallRow | undefined = rows.find((r) => r.person_key === who.key && isText(r.slot) && r.status !== "failed" && Date.now() - Date.parse(r.updated_at) < THREAD_MS);
  if (!thread) {
    const { data, error } = await admin.from("schedule_calls").insert({ slot: `in-text-${id}`, person_key: who.key, person_name: who.name, role: who.role, work_date: workDate, why: "They texted him.", items: [], status: "texted" }).select("*").single();
    if (error && error.code !== "23505") throw new Error(error.message);
    thread = (data ?? rows.find((r) => r.slot === `in-text-${id}`)) as unknown as CallRow | undefined;
    if (!thread) throw new Error("No thread to answer in");
  }
  // A second try after a failure does not write their words down twice.
  const before: Turn[] = thread.transcript, tail = before.slice(-said.length).map((t) => t.text), again = said.every((s, i) => before.at(-said.length + i)?.by === "person" && tail[i] === s);
  const turns: Turn[] = again ? before : [...before, ...said.map((text) => ({ by: "person" as const, text }))];
  const save = async (fields: Partial<CallRow>) => {
    const { error } = await admin.from("schedule_calls").update({ transcript: turns, ...fields, updated_at: new Date().toISOString() }).eq("id", thread!.id);
    if (error) throw new Error(error.message);
  };
  await save({});
  const answer = async (words: string) => {
    if (!words) return;
    const sentToday = turns.filter((t) => t.by === "agent").length;
    if (sentToday >= REPLIES_A_DAY) return;
    // Somebody who texts us without having said yes is read, not texted back. Not reaching them is no reason to lose what they said.
    try { await sendText(admin, who, words); turns.push({ by: "agent", text: words }); } catch (e) { console.error("[texts] reply not sent", e instanceof Error ? e.message.slice(0, 200) : "unknown"); }
  };
  if (someoneHurt(said.join(" "))) { await answer(HURT_TEXT); return save({ status: "done", outcome: "emergency" }); }

  // Fresh short codes: the board may have moved since we asked.
  const code = (list: CallItem[], from: number) => list.map((i, n) => ({ ...i, code: `T${from + n + 1}` }));
  const asked = code(thread.items, 0), items = code(mayHear(ctx, who, today, workDate).filter((i) => !asked.some((a) => a.projectId === i.projectId)), asked.length), all = [...asked, ...items];
  const days = [today];
  for (let d = workDate; days.length < 7; d = workDateAfter(d)) days.push(d);
  const client = await getAnthropicClient(admin);
  const m = await client.beta.messages.parse({
    model: MODEL, max_tokens: 3000, output_config: { effort: "low", format: betaZodOutputFormat(replySchema) }, system: TEXTER,
    messages: [{ role: "user", content: `${briefText({ name: who.name, role: who.role, today, workDate, now: etTimeLabel(new Date()), days, items, asked, boss: isBoss(who) })}\n\nThe texts so far, newest last:\n${turns.map((t) => `${t.by === "agent" ? "You" : who.name}: ${t.text}`).join("\n")}` }],
  }, { timeout: 60_000 });
  await logAiUsage({ endpoint: "schedule-text", model: m.model, supabase: admin, inputTokens: m.usage.input_tokens, outputTokens: m.usage.output_tokens, context: thread.id });
  if (m.stop_reason !== "end_turn" || !m.parsed_output) throw new Error(`No answer from Claude (${m.stop_reason})`);
  const r = m.parsed_output;
  let notes: CallNote[] = thread.notes ?? [];
  for (const raw of r.notes) { const c = checkNote(tidyNote(raw, all), all, turns); if ("note" in c && c.note.day >= today && c.note.day <= addDays(today, 60)) notes = addNote(notes, c.note); }
  if (r.outcome === "stop") { if (who.phone) await stopTexts(admin, who.phone, said.at(-1) ?? "stop"); return save({ notes, status: "done", outcome: "no_texts" }); }
  // What they said is kept before the reply goes out.
  await save({ notes });
  await answer(plainText(r.reply));
  await save({ notes, ...(r.outcome === "open" ? { status: "texted" as const, outcome: null } : { status: "done" as const, outcome: r.outcome }) });
}
