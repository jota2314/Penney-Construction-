import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { getAnthropicClient, logAiUsage } from "@/lib/ai/claude";
import type { createAdminClient } from "@/lib/supabase/admin";
import { pokeBoard } from "./board";
import { startLine, type Block, type Model, type Socket } from "./line";
import type { CallRow } from "./log";
import { opening, openingIn, TALKER, TOOLS } from "./talk";
import { TALK_SECONDS } from "./twilio";

type Admin = ReturnType<typeof createAdminClient>;
const MODEL = "claude-haiku-5-5", BACKUP = "claude-sonnet-5-6";

/** Take the call that was planned under this id. Each one can be taken once. */
export async function answerCall(admin: Admin, ws: Socket, callId: string, sid: string) {
  const { data, error } = await admin.from("schedule_calls")
    .update({ status: "talking", call_sid: sid, updated_at: new Date().toISOString() })
    .eq("id", callId).eq("status", "calling").select("*").maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const row = data as unknown as CallRow, calledIn = row.slot.startsWith("in-");
  const client = await getAnthropicClient(admin);
  const used = { input: 0, output: 0, write: 0, read: 0 };
  let failedOnce = false;
  const model: Model = async (messages, onText, signal) => {
    const name = failedOnce ? BACKUP : MODEL;
    try {
      const stream = client.messages.stream({
        model: name, max_tokens: 1500, output_config: { effort: "low" }, tools: TOOLS as Anthropic.Tool[],
        // Nothing before the first word. The backup always thinks a little and takes no setting for it.
        ...(name === MODEL ? { thinking: { type: "disabled" as const } } : {}),
        system: [{ type: "text", text: TALKER }, { type: "text", text: row.brief, cache_control: { type: "ephemeral" } }],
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
    model: MODEL, max_tokens: 1, output_config: { effort: "low" }, thinking: { type: "disabled" }, tools: TOOLS as Anthropic.Tool[],
    system: [{ type: "text", text: TALKER }, { type: "text", text: row.brief, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: "Hi" }],
  }, { maxRetries: 0, timeout: 8000 }).catch(() => {});
  const update = async (fields: Record<string, unknown>) => {
    const { error: e } = await admin.from("schedule_calls").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", row.id);
    if (e) console.error("[calls] save failed", e.message);
  };
  const line = startLine({
    ws, items: row.items, model, name: row.person_name.split(/\s+/)[0], maxMs: (TALK_SECONDS - 15) * 1000,
    calledIn, hello: calledIn ? openingIn(row.person_key.startsWith("unknown:") ? null : row.person_name.split(/\s+/)[0]) : opening(row.person_name.split(/\s+/)[0], row.work_date),
    save: ({ notes, turns }) => void update({ notes, transcript: turns }),
  });
  const saved = line.finished.then(async (r) => {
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
