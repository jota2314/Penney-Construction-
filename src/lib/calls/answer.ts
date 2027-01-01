import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { getAnthropicClient, logAiUsage } from "@/lib/ai/claude";
import type { createAdminClient } from "@/lib/supabase/admin";
import { etTimeLabel, todayET } from "@/lib/sub-portal/et-day";
import { workDateAfter } from "@/lib/tomorrow/run";
import { pokeBoard } from "./board";
import { takeComputer } from "./computer";
import { COMPUTER_TOOL, openingDone, talkerFor } from "./computer-words";
import { takePushes } from "./push";
import { openingPush, PUSH_TOOL } from "./push-words";
import { openingDay, studyBrief, studyFor } from "./study";
import { takeDesk } from "./desk";
import { deskBrief, DESK_TOOLS } from "./desk-words";
import { lessonsFor } from "./lessons";
import { takeAsks } from "./sub-calls";
import { SUB_TOOL, subTalker } from "./sub-call-words";
import { startLine, type Block, type Model, type Socket } from "./line";
import type { CallRow } from "./log";
import { takeOrders } from "./orders";
import { MAIN_TALKER, mainBrief } from "./main-words";
import { doTool, opening, openingAsked, openingBack, openingIn, openingOffer, openingTry, phoneRobot, TALKER, TOLD, TOOLS as BASE } from "./talk";
import { TALK_SECONDS } from "./twilio";

type Admin = ReturnType<typeof createAdminClient>;
/** The quick one for the crew. Jorge gets the smarter one (12/31), and each stands in for the other. */
const QUICK = "claude-haiku-5-5", SMART = "claude-sonnet-5-6";

/** Take the call that was planned under this id. Each one can be taken once. */
export async function answerCall(admin: Admin, ws: Socket, callId: string, sid: string) {
  const { data, error } = await admin.from("schedule_calls")
    .update({ status: "talking", call_sid: sid, updated_at: new Date().toISOString() })
    .eq("id", callId).eq("status", "calling").select("*").maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const row = data as unknown as CallRow, calledIn = row.slot.startsWith("in-");
  const lookOnly = !!row.can_do?.lookOnly, orders = lookOnly ? undefined : takeOrders(admin, row), news = orders?.news ?? [], desk = takeDesk(admin, row, news);
  const computer = await takeComputer(admin, row, news).catch(() => undefined);
  // He called, or his computer is calling him back: he gets his main assistant, not the scheduler. Calls with questions for him stay as they were.
  const main = !!computer && (calledIn || row.slot.startsWith("pc-") || ["day-", "push-"].some((s) => row.slot.startsWith(s))), asks = await takeAsks(admin, row).catch((e) => { console.error("[calls] asks", e instanceof Error ? e.message.slice(0, 200) : "unknown"); return undefined; });
  // A price said on the phone has to be heard right, so a sub who owes us one gets the smarter one too.
  const talker = main ? MAIN_TALKER : desk ? talkerFor(TALKER) : asks ? subTalker(TALKER) : TALKER, MODEL = computer || asks ? SMART : QUICK, BACKUP = MODEL === SMART ? QUICK : SMART;
  const ahead: string[] = [];
  for (let d = row.work_date; ahead.length < 6; d = workDateAfter(d)) ahead.push(d);
  // Without them he still talks, so a failed lookup never costs the call.
  const keys = [row.person_key, ...(row.can_do?.name === "Jorge" || row.person_key === "voice-test" ? ["jorge", "voice-test"] : [])];
  const [before, lessons, study] = main ? await Promise.all([computer!.before().catch(() => null), lessonsFor(admin).catch((e) => { console.error("[calls] lessons", e instanceof Error ? e.message.slice(0, 200) : "unknown"); return [] as string[]; }), studyFor(admin, keys, row.id).catch((e) => { console.error("[calls] study", e instanceof Error ? e.message.slice(0, 200) : "unknown"); return null; })]) : [null, [], null];
  const plain = main ? mainBrief(row.can_do!, { today: todayET(), now: etTimeLabel(new Date()), days: ahead, computer: computer!.brief, before, lessons, study: study ? studyBrief(study) : undefined }) : desk ? `${row.brief}\n\n${deskBrief(row.can_do!.name, lookOnly ? row.can_do!.jobs : undefined)}${computer ? `\n\n${computer.brief}` : ""}` : row.brief;
  // What he is pushing on this person's own jobs. If it can't be looked up, the call goes on without it.
  const pushes = await takePushes(admin, row).catch((e) => { console.error("[calls] pushes", e instanceof Error ? e.message.slice(0, 200) : "unknown"); return undefined; });
  const brief = [plain, pushes?.brief, asks?.brief].filter(Boolean).join("\n\n");
  const TOOLS = row.can_do ? [...BASE, ...(lookOnly ? [] : [doTool(row.can_do)]), ...(desk ? DESK_TOOLS : []), ...(computer ? [COMPUTER_TOOL] : []), ...(pushes ? [PUSH_TOOL] : [])] : asks ? [...BASE, SUB_TOOL] : BASE, me = row.person_name.split(/\s+/)[0];
  // Told once is told. If it can't be looked up, he says it.
  const [client, past] = await Promise.all([
    getAnthropicClient(admin),
    admin.from("schedule_calls").select("transcript").in("person_key", keys).neq("id", row.id).in("outcome", ["settled", "partly", "busy", "hung_up"]).order("created_at", { ascending: false }).limit(20),
  ]);
  const told = !row.person_key.startsWith("unknown:") && (past.data ?? []).some((p) => {
    const t = p.transcript as CallRow["transcript"], at = t.findIndex((x) => x.by === "agent" && TOLD.test(x.text));
    return at >= 0 && t.slice(at + 1).some((x) => x.by === "person" && !phoneRobot(x.text, true));
  });
  const used = { input: 0, output: 0, write: 0, read: 0 };
  let failedOnce = false;
  const model: Model = async (messages, onText, signal) => {
    const name = failedOnce ? BACKUP : MODEL;
    try {
      const stream = client.messages.stream({
        model: name, max_tokens: 1500, output_config: { effort: "low" }, tools: TOOLS as Anthropic.Tool[],
        // Nothing before the first word. The backup always thinks a little and takes no setting for it.
        ...(name === QUICK ? { thinking: { type: "disabled" as const } } : {}),
        system: [{ type: "text", text: talker }, { type: "text", text: brief, cache_control: { type: "ephemeral" } }],
        messages: messages as Anthropic.MessageParam[],
      }, { signal, maxRetries: 0, timeout: 15_000 });
      stream.on("text", onText);
      const m = await stream.finalMessage();
      used.input += m.usage.input_tokens; used.output += m.usage.output_tokens;
      used.write += m.usage.cache_creation_input_tokens ?? 0; used.read += m.usage.cache_read_input_tokens ?? 0;
      if (m.stop_reason !== "end_turn" && m.stop_reason !== "tool_use") throw new Error(`Claude stopped: ${m.stop_reason}`);
      return m.content as unknown as Block[];
    } catch (e) {
      if (!signal.aborted) { failedOnce = true; console.error("[calls] Claude failed", { model: name, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
      throw e;
    }
  };
  // While the opening plays, get the connection and the instructions ready so the first answer is quick too.
  void client.messages.create({
    model: MODEL, max_tokens: 1, output_config: { effort: "low" }, ...(MODEL === QUICK ? { thinking: { type: "disabled" as const } } : {}), tools: TOOLS as Anthropic.Tool[],
    system: [{ type: "text", text: talker }, { type: "text", text: brief, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: "Hi" }],
  }, { maxRetries: 0, timeout: 8000 }).catch(() => {});
  const update = async (fields: Record<string, unknown>) => {
    const { error: e } = await admin.from("schedule_calls").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", row.id);
    if (e) console.error("[calls] save failed", e.message);
  };
  const line = startLine({
    ws, items: row.items.length || !row.can_do ? row.items : row.can_do.jobs.map((j) => ({ code: j.code, projectId: j.projectId, job: j.job, ask: "", options: "" })), act: orders?.act, news, toldNow: computer?.toldNow, desk: asks ? (tool, input) => (tool === SUB_TOOL.name ? asks.run(input) : Promise.resolve("No such tool.")) : desk && ((tool, input, heard) => (pushes && tool === PUSH_TOOL.name ? pushes.run(input, heard) : computer && tool === COMPUTER_TOOL.name ? computer.run(input, heard) : desk.run(tool, input))), model, name: row.person_name.split(/\s+/)[0], maxMs: (TALK_SECONDS - 15) * 1000,
    calledIn, silence: main ? 15_000 : undefined, hello: row.person_key === "voice-test" ? openingTry(me, told) : calledIn ? openingIn(row.person_key.startsWith("unknown:") ? null : me, told) : row.slot.startsWith("ask-") ? openingAsked(me, row.why.split(" ")[0], told) : row.slot.startsWith("push-") && pushes ? openingPush(me, pushes.jobs, told) : row.slot.startsWith("day-") ? openingDay(me, study) : row.slot.startsWith("pc-") ? openingDone(me) : row.slot.startsWith("back-") ? openingBack(me, told) : !row.items.length ? openingOffer(me, row.can_do?.waiting, told) : opening(me, told),
    save: ({ notes, turns }) => void update({ notes, transcript: turns }),
  });
  const saved = line.finished.then(async (r) => {
    desk?.finish();
    computer?.finish();
    await orders?.finish();
    await pushes?.finish(["voicemail", "silent", "failed", "busy"].includes(r.outcome) || !r.turns.some((t) => t.by === "person")).catch((e) => console.error("[calls] pushes", e instanceof Error ? e.message.slice(0, 200) : "unknown"));
    await update({
      status: "done", outcome: r.outcome, notes: r.notes, transcript: r.turns,
      detail: r.trouble.length ? r.trouble.join(" | ").slice(0, 500) : null,
    });
    await pokeBoard();
    const waits = [...r.waits].sort((a, b) => a - b);
    console.log("[calls] call ended", { call: row.id, outcome: r.outcome, notes: r.notes.length, trouble: r.trouble.length, middleWaitMs: waits[waits.length >> 1] ?? null });
    await logAiUsage({
      endpoint: "schedule-call", model: MODEL, supabase: admin, inputTokens: used.input, outputTokens: used.output,
      cacheWriteTokens: used.write, cacheReadTokens: used.read, context: row.id,
    });
  });
  return { line, saved };
}
