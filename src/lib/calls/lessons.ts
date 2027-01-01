import type { createAdminClient } from "@/lib/supabase/admin";

/** Lessons for Max are saved in the shared memory (agent_memory) under this name. */
export const LESSONS_KEY = "max_phone";

/** What Jorge taught him on earlier calls (Jorge, 12/31: "teach you how to do the right job"). Only what a person taught or corrected. */
export async function lessonsFor(admin: ReturnType<typeof createAdminClient>): Promise<string[]> {
  const { data, error } = await admin.from("agent_memory").select("title,content")
    .eq("agent_key", LESSONS_KEY).eq("scope", "global").eq("is_active", true).in("source", ["user_taught", "correction"])
    .order("updated_at", { ascending: false }).limit(25);
  if (error) throw new Error(error.message);
  return (data ?? []).map((l) => `${l.title}: ${l.content}`.replace(/\s+/g, " ").trim().slice(0, 700));
}
