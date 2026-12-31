import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

/**
 * Get an authenticated Anthropic client.
 * Reads the API key from env vars first, then Supabase app_settings.
 * Pass `db` (an admin client) from crons: with nobody signed in, the default
 * cookie client cannot read app_settings.
 */
export async function getAnthropicClient(db?: SupabaseClient): Promise<Anthropic> {
  // Try env vars first (fastest)
  let apiKey = process.env.CLAUDE_KEY
    || process.env.ANTHROPIC_API_KEY
    || process.env.ANTHROPIC_KEY;

  // Fall back to Supabase app_settings
  if (!apiKey) {
    const supabase = db ?? (await createClient());
    const { data: setting } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", "anthropic_api_key")
      .single();

    if (setting?.value) {
      apiKey = setting.value;
    }
  }

  if (!apiKey) {
    throw new Error("No Anthropic API key configured. Go to Settings to add your key.");
  }

  return new Anthropic({ apiKey });
}

/**
 * Returns the current date/time string for AI prompts.
 * Format: "Sunday, March 30, 2026 at 7:15 PM EDT"
 */
export function nowStamp(): string {
  const now = new Date().toLocaleString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    timeZone: "America/New_York",
  });

  // Generate next 14 days calendar so AI never guesses wrong on dates
  const calendar: string[] = [];
  for (let i = 0; i < 14; i++) {
    const d = new Date();
    d.setDate(d.getDate() + i);
    const day = d.toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
      timeZone: "America/New_York",
    });
    calendar.push(`  ${i === 0 ? "TODAY" : `+${i}`}: ${day}`);
  }

  return `${now}\n\nCALENDAR (use this for date math — do NOT guess):\n${calendar.join("\n")}`;
}

/** Primary model — Sonnet 4 (best cost/quality ratio) */
export const CLAUDE_MODEL = "claude-sonnet-4-20250514";

/** Latest Sonnet — Sonnet 4.6 (main chat default; best cost/quality for everyday work) */
export const CLAUDE_SONNET_4_6 = "claude-sonnet-4-6";

/** Sonnet 5.5 — newest Sonnet, cheaper per token than 4.6 (receipt + bill scans) */
export const CLAUDE_SONNET_5_5 = "claude-sonnet-5-5";

/** Latest Opus — Opus 4.6 (most intelligent; best for drawings analysis) */
export const CLAUDE_OPUS_4_6 = "claude-opus-4-6";

/** Opus 5.5 — current Opus (grades the PM training test) */
export const CLAUDE_OPUS_5_5 = "claude-opus-5-5";

/** Opus 5.6 — newest Opus, same price as 5.5 (drafts tomorrow's schedule) */
export const CLAUDE_OPUS_5_6 = "claude-opus-5-6";

/** Premium model — Opus 4 (smartest, for main AI assistant) */
export const CLAUDE_OPUS = CLAUDE_OPUS_4_6;

/** Fallback models in order */
export const CLAUDE_FALLBACK_MODELS = [
  CLAUDE_SONNET_4_6,
  CLAUDE_MODEL,
];

/** Sonnet fallback chain for main chat */
export const CLAUDE_SONNET_FALLBACK = [
  "claude-sonnet-4-6",
  "claude-sonnet-4-20250514",
];

/** Opus fallback chain for drawings analysis (takeoff-full-analyze, takeoff-scope-to-estimate) */
export const CLAUDE_OPUS_FALLBACK = [
  "claude-opus-4-6",
  "claude-opus-4-0-20250514",
  "claude-sonnet-4-20250514",
];

/** Cheap model for simple tasks like PDF text extraction */
export const CLAUDE_HAIKU = "claude-haiku-4-5-20251001";

// ── Cost tracking ────────────────────────────────────

// Pricing per million tokens (in cents)
const MODEL_PRICING: Record<string, { input: number; output: number }> = {
  "claude-opus-5-6":               { input: 400,  output: 2000 },
  "claude-opus-5-5":               { input: 400,  output: 2000 },
  "claude-opus-4-6":               { input: 1500, output: 7500 },
  "claude-opus-4-0-20250514":      { input: 1500, output: 7500 },
  "claude-sonnet-5-6":             { input: 200,  output: 1000 },
  "claude-sonnet-5-5":             { input: 200,  output: 1000 },
  "claude-sonnet-4-6":            { input: 300,  output: 1500 },
  "claude-sonnet-4-20250514":      { input: 300,  output: 1500 },
  "claude-3-5-sonnet-20241022":    { input: 300,  output: 1500 },
  "claude-haiku-4-5-20251001":     { input: 100,  output: 500  },
};

/**
 * Calculate cost in cents for a given model and token usage. Prompt-cache
 * writes bill at 1.25x the input rate and cache reads at 0.1x.
 */
export function calcCostCents(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cache: { writeTokens?: number; readTokens?: number } = {}
): number {
  const pricing = MODEL_PRICING[model] || { input: 300, output: 1500 };
  const inputCost =
    ((inputTokens + (cache.writeTokens ?? 0) * 1.25 + (cache.readTokens ?? 0) * 0.1) / 1_000_000) *
    pricing.input;
  const outputCost = (outputTokens / 1_000_000) * pricing.output;
  return Math.round((inputCost + outputCost) * 100) / 100; // round to 2 decimal cents
}

/**
 * Log AI usage to the database. Fire-and-forget (doesn't block the response).
 *
 * Pass `supabase` (an admin client) from crons and webhooks: the default
 * cookie client has no signed-in user there, so RLS silently drops the insert.
 *
 * Test runs cost real money too, so they are logged as well (Jorge, 12/31),
 * with "test:" in front of the endpoint. Anything not running on the live app
 * counts as a test; pass `test: true` for a dry run on the live app.
 */
export async function logAiUsage(opts: {
  userId?: string;
  endpoint: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens?: number;
  cacheReadTokens?: number;
  context?: string;
  supabase?: SupabaseClient;
  test?: boolean;
}): Promise<void> {
  try {
    const costCents = calcCostCents(opts.model, opts.inputTokens, opts.outputTokens, {
      writeTokens: opts.cacheWriteTokens,
      readTokens: opts.cacheReadTokens,
    });
    const supabase = opts.supabase ?? (await createClient());
    const test = opts.test || process.env.NODE_ENV !== "production" || (!!process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production");
    const row = {
      user_id: opts.userId || null,
      endpoint: test ? `test:${opts.endpoint}` : opts.endpoint,
      model: opts.model,
      input_tokens: opts.inputTokens,
      output_tokens: opts.outputTokens,
      cost_cents: Math.round(costCents * 100), // store as integer cents
      context: opts.context || null,
    };
    let { error } = await supabase.from("ai_usage_logs").insert(row);
    // A made-up test user is not in the users table (23503). The cost still counts.
    if (error?.code === "23503") ({ error } = await supabase.from("ai_usage_logs").insert({ ...row, user_id: null }));
    if (error) console.warn("[ai usage] not logged", opts.endpoint, error.message);
  } catch (e) {
    // Non-critical — don't block the response
    console.warn("[ai usage] not logged", opts.endpoint, e instanceof Error ? e.message : "unknown");
  }
}

/**
 * Call Claude with automatic model fallback.
 */
export async function callClaude(
  system: string,
  userMessage: string,
  maxTokens: number = 4096
): Promise<string> {
  const anthropic = await getAnthropicClient();
  const failures: string[] = [];

  for (const model of CLAUDE_FALLBACK_MODELS) {
    try {
      const message = await anthropic.messages.create({
        model,
        max_tokens: maxTokens,
        system,
        messages: [{ role: "user", content: userMessage }],
      });

      // Log usage
      if (message.usage) {
        logAiUsage({
          endpoint: "callClaude",
          model,
          inputTokens: message.usage.input_tokens,
          outputTokens: message.usage.output_tokens,
        });
      }

      const content = message.content[0]?.type === "text" ? message.content[0].text.trim() : "";
      if (content) return content;
    } catch (error) {
      failures.push(
        `${model}: ${error instanceof Error ? error.message : "Unknown error"}`,
      );
      continue;
    }
  }

  console.error(`[callClaude] all models failed: ${failures.join(" | ")}`);
  throw new Error("All Claude models failed");
}
