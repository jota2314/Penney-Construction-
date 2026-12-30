import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CLAUDE_OPUS_5_6, logAiUsage } from "@/lib/ai/claude";
import { APP_TOOLS, appCard, appEffect, isApp, mailBlocked, runApp, type App } from "./app-tools";
import { cardFor, NoCard } from "./card";
import { callTool, failed, listTools, type Connector, type Result } from "./connector";
import { OPEN_SCREEN, OWN_TOOLS, placeOf, runOwn } from "./own-tools";
import { effectOf, plain, PREVIEWS, type Effect } from "./policy";
import { screenNote, SYSTEM, type Job } from "./prompt";
import type { Card, RobotAsk, RobotEvent } from "./types";

/**
 * One turn with the assistant. Looking up and everyday work run at once. Anything policy.ts calls "ask" stops here
 * until the person taps its card. The talk itself lives on their screen and comes back whole and unchanged each time.
 */
const ROUNDS = 24;
type Args = Record<string, unknown>;
type Use = Anthropic.ToolUseBlockParam;

export type Deps = {
  client: Pick<Anthropic, "messages">; connector: Connector; db: SupabaseClient; app: App; who: { id: string; name: string; role: string; email?: string };
  signal?: AbortSignal; usage?: typeof logAiUsage;
};

const uses = (m?: Anthropic.MessageParam) => m?.role === "assistant" && Array.isArray(m.content) ? m.content.filter((b): b is Use => b.type === "tool_use") : [];
const isOwn = (name: string) => OWN_TOOLS.some((t) => t.name === name);
const effect = (name: string, args: Args): Effect => name === OPEN_SCREEN ? "read" : isOwn(name) ? "do" : isApp(name) ? appEffect(name, args) : effectOf(name, args);

/** A cache mark on the newest message only for this request; what is kept and sent back later has none. */
export function marked(messages: Anthropic.MessageParam[]): Anthropic.MessageParam[] {
  const last = messages.at(-1);
  if (last?.role !== "user" || !Array.isArray(last.content) || !last.content.length) return messages;
  const content = [...last.content];
  const end = content[content.length - 1];
  if (end.type !== "text" && end.type !== "tool_result") return messages;
  content[content.length - 1] = { ...end, cache_control: { type: "ephemeral" } };
  return [...messages.slice(0, -1), { role: "user", content }];
}

export function check(tools: Anthropic.Tool[], name: string, input: unknown): { args: Args } | { why: string } {
  const schema = tools.find((t) => t.name === name)?.input_schema;
  if (!schema) return { why: "There is no such tool." };
  if (!input || typeof input !== "object" || Array.isArray(input)) return { why: "Bad input: it must be an object." };
  const known = Object.keys((schema.properties as object | undefined) ?? {});
  const missing = ((schema.required as string[] | undefined) ?? []).filter((k) => (input as Args)[k] === undefined && k !== "authorized");
  const extra = Object.keys(input).filter((k) => !known.includes(k));
  if (missing.length || extra.length) return { why: `Bad input.${missing.length ? ` Missing: ${missing.join(", ")}.` : ""}${extra.length ? ` Unknown: ${extra.join(", ")}.` : ""}` };
  return { args: input as Args };
}

export async function robot(ask: RobotAsk, emit: (e: RobotEvent) => void, d: Deps): Promise<void> {
  const { db, connector, signal } = d;
  const messages = [...ask.messages];
  const push = (m: Anthropic.MessageParam) => { messages.push(m); emit({ type: "push", messages: [m] }); };
  /** The history of what it did is a help; the work goes on when a row cannot be written. */
  const log = async (kind: "said" | "did" | "declined", words: string, tool: string | null = null, ok = true, tapped = false) => {
    const { error } = await db.from("robot_log").insert({ user_id: d.who.id, kind, words: words.slice(0, 2000), tool, ok, tapped });
    if (error) console.warn("robot_log:", error.message);
  };
  const result = (call: Use, r: Pick<Result, "ok" | "content">): Anthropic.ToolResultBlockParam => ({ type: "tool_result", tool_use_id: call.id, content: r.content, ...(r.ok ? {} : { is_error: true }) });

  const doIt = async (call: Use, args: Args, how: Effect, tapped: boolean) => {
    emit({ type: "status", text: `${plain(call.name)}…` });
    const r = isOwn(call.name) ? await runOwn(call.name, args, connector, db) : isApp(call.name) ? await runApp(call.name, args, d) : (await mailBlocked(args, d)) ?? await callTool(connector, call.name, args, AbortSignal.timeout(180_000));
    if (how !== "read") {
      emit({ type: "did", ok: r.ok, text: r.ok ? plain(call.name) : `${plain(call.name)}: ${r.error}` });
      await log("did", JSON.stringify(args), call.name, r.ok, tapped);
    }
    const place = !r.ok ? null : call.name === OPEN_SCREEN ? { href: String(args.path), words: [] } : how === "read" ? null : placeOf(call.name, args, r.text);
    if (place) emit({ type: "go", ...place });
    return result(call, r);
  };

  /** The card, with what the connector itself says would happen. An error means it cannot be offered. */
  const offer = async (call: Use, args: Args): Promise<Card> => {
    if (isApp(call.name)) return appCard(call.id, call.name, args, d);
    let seen: string | undefined;
    if (PREVIEWS.has(call.name)) {
      emit({ type: "status", text: "Getting it ready for you to check…" });
      const { authorized: _a, preview_code, ...dry } = args;
      const r = await callTool(connector, call.name, dry, AbortSignal.timeout(120_000));
      if (!r.ok) throw new NoCard(r.error ?? "It cannot be done.");
      seen = r.text;
      if (call.name === "send_client_invoice") {
        const now = (() => { try { return JSON.parse(r.text).preview_code; } catch { return undefined; } })();
        if (!now || now !== preview_code) throw new NoCard(`Call it again with the same fields, authorized true and preview_code ${JSON.stringify(now ?? null)}. Nothing was sent.`);
      }
    }
    return cardFor(call.id, call.name, args, db, seen);
  };

  try {
    const tools = [...(await listTools(connector)).filter((t) => effectOf(t.name) !== "out"), ...OWN_TOOLS, ...APP_TOOLS];
    const next: Anthropic.ContentBlockParam[] = [];
    const ready = new Map((ask.answers?.ready ?? []).map((r) => [r.tool_use_id, r]));
    const yes = new Set(ask.answers?.yes ?? []);
    for (const call of uses(messages.at(-1))) {
      const had = ready.get(call.id);
      if (had) { next.push(had); continue; }
      const ok = check(tools, call.name, call.input);
      if (yes.has(call.id) && "args" in ok) {
        const needs = "authorized" in ((tools.find((t) => t.name === call.name)!.input_schema.properties as object | undefined) ?? {});
        next.push(await doIt(call, needs ? { ...ok.args, authorized: true } : ok.args, "ask", true));
      } else {
        await log("declined", JSON.stringify(call.input), call.name);
        next.push({ type: "tool_result", tool_use_id: call.id, content: "The person tapped Cancel, or went on to something else. It was not done." });
      }
    }
    const said = ask.said?.trim();
    if (said) {
      await log("said", said);
      for (const f of ask.files ?? []) if (f.picture) next.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: f.picture } });
      // A help only: without it the assistant still looks jobs up.
      const jobs = ask.messages.length ? [] : ((await db.from("projects").select("id, name, status").in("status", ["lead", "estimating", "proposal_sent", "contracted", "in_progress", "audit"])).data ?? []) as Job[];
      next.push({ type: "text", text: `${screenNote(d.who, ask.seen, ask.files, jobs, ask.aloud)}\n\n${said}` });
    }
    if (!next.length) return emit({ type: "error", text: "Say or type what you need." });
    push({ role: "user", content: next });

    for (let round = 0; round < ROUNDS; round++) {
      if (signal?.aborted) return;
      emit({ type: "status", text: round ? "Working…" : "Thinking…" });
      const stream = d.client.messages.stream({
        model: CLAUDE_OPUS_5_6, max_tokens: 32_000, tools, output_config: { effort: "medium" },
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }], messages: marked(messages),
      }, { signal });
      stream.on("text", (t) => emit({ type: "text", text: t }));
      const m = await stream.finalMessage();
      void (d.usage ?? logAiUsage)({ userId: d.who.id, endpoint: "robot", model: CLAUDE_OPUS_5_6, inputTokens: m.usage.input_tokens, outputTokens: m.usage.output_tokens, cacheWriteTokens: m.usage.cache_creation_input_tokens ?? 0, cacheReadTokens: m.usage.cache_read_input_tokens ?? 0, supabase: db });
      if (m.stop_reason === "refusal") return emit({ type: "error", text: "I can't do that one. Try saying it another way." });
      const wants = m.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
      // Cut off partway: what it asked for may be half written, so none of it runs.
      if (m.stop_reason !== "tool_use" && wants.length) return emit({ type: "error", text: "That was too much in one go. Ask for one part at a time." });
      push({ role: "assistant", content: m.content });
      if (!wants.length) {
        if (m.stop_reason === "max_tokens") return emit({ type: "error", text: "I ran out of room there. Ask for one part at a time." });
        return emit({ type: "done" });
      }

      const plan = wants.map((call) => { const ok = check(tools, call.name, call.input); return { call, ok, how: "args" in ok ? effect(call.name, ok.args) : ("read" as Effect) }; });
      const results = new Map<string, Anthropic.ToolResultBlockParam>();
      const cards: Card[] = [];
      // Looking up goes side by side. Changes go one after the other, in the order asked.
      await Promise.all(plan.map(async ({ call, ok, how }) => {
        if (!("args" in ok)) results.set(call.id, result(call, failed(ok.why)));
        else if (how === "out") results.set(call.id, result(call, failed("That tool is not available here.")));
        else if (how === "read") results.set(call.id, await doIt(call, ok.args, how, false));
      }));
      for (const { call, ok, how } of plan) {
        if (!("args" in ok) || results.has(call.id)) continue;
        if (how === "do") { results.set(call.id, await doIt(call, ok.args, how, false)); continue; }
        try { cards.push(await offer(call, ok.args)); }
        catch (e) {
          if (!(e instanceof NoCard)) throw e;
          results.set(call.id, result(call, failed(e.message)));
        }
      }
      const done = wants.flatMap((w) => results.get(w.id) ?? []);
      if (cards.length) return emit({ type: "ask", cards, ready: done });
      emit({ type: "clear" });
      push({ role: "user", content: done });
    }
    emit({ type: "error", text: "That took a lot of steps. Tell me to go on and I'll pick it up from here." });
  } catch (e) {
    if (signal?.aborted) return;
    console.error("robot:", e instanceof Error ? `${e.name} ${e.message.slice(0, 300)}` : "error");
    emit({ type: "error", text: "Something went wrong on my side. Check what was done before you ask again." });
  }
}
