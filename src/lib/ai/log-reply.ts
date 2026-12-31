import type Anthropic from "@anthropic-ai/sdk";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAiUsage } from "./claude";

/**
 * Put one Claude answer in the usage log. Call it right after
 * `messages.create`, before the answer is read, so an unusable answer still
 * counts: it was paid for too. Saves without anybody signed in, never throws.
 */
export async function logReply(endpoint: string, reply: Pick<Anthropic.Message, "model" | "usage">): Promise<void> {
  try {
    await logAiUsage({
      endpoint, model: reply.model, supabase: createAdminClient(),
      inputTokens: reply.usage.input_tokens, outputTokens: reply.usage.output_tokens,
      cacheWriteTokens: reply.usage.cache_creation_input_tokens ?? 0, cacheReadTokens: reply.usage.cache_read_input_tokens ?? 0,
    });
  } catch (e) {
    console.warn("[ai usage] not logged", endpoint, e instanceof Error ? e.message : "unknown");
  }
}
