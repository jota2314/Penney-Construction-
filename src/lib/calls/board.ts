import "server-only";
import { todayET } from "@/lib/sub-portal/et-day";
import type { createAdminClient } from "@/lib/supabase/admin";
import { planAfterCalls, workDateAfter } from "@/lib/tomorrow/run";
import { recentCalls } from "./log";
import { LOOKING_KEY } from "./look";

type Admin = ReturnType<typeof createAdminClient>;
/** Up to which call the board already knows. */
const DONE_KEY = "schedule_calls_on_board";

/** Put what people just said on the Job Board. Waits for the last open call, and one run does it for all of them. */
export async function boardAfterCalls(admin: Admin) {
  const today = todayET(), workDate = workDateAfter(today), rows = await recentCalls(admin, today, 0);
  if (rows.some((r) => (r.status === "talking" || r.status === "calling") && Date.now() - Date.parse(r.updated_at) < 6 * 60_000)) return { skipped: "still on a call" };
  const settings = admin.from("app_settings");
  const seeded = await settings.upsert({ key: DONE_KEY, value: new Date(0).toISOString() }, { onConflict: "key", ignoreDuplicates: true });
  if (seeded.error) throw new Error(seeded.error.message);
  const { data: was, error } = await admin.from("app_settings").select("value").eq("key", DONE_KEY).single();
  if (error) throw new Error(error.message);
  const news = rows.filter((r) => r.status === "done" && !r.person_key.startsWith("unknown:") && r.person_key !== "voice-test" && Date.parse(r.updated_at) > Date.parse(was.value) && r.notes.some((n) => n.projectId && n.day === workDate));
  if (!news.length) return { skipped: "nothing new" };
  // Whoever moves the mark does the work. Two calls ending together cannot both run it.
  const mark = new Date(Math.max(...news.map((r) => Date.parse(r.updated_at)))).toISOString();
  const { data: won, error: claimError } = await admin.from("app_settings").update({ value: mark }).eq("key", DONE_KEY).eq("value", was.value).select("key");
  if (claimError) throw new Error(claimError.message);
  if (!won?.length) return { skipped: "already being done" };
  const jobs = [...new Set(news.flatMap((r) => r.notes.flatMap((n) => (n.projectId && n.day === workDate ? [n.projectId] : []))))];
  const looking = (value: string) => admin.from("app_settings").upsert({ key: LOOKING_KEY, value }, { onConflict: "key" });
  await looking(new Date().toISOString());
  try { return await planAfterCalls(admin, jobs); }
  catch (e) {
    // Give it back, so the next call or the next hour tries again.
    await admin.from("app_settings").update({ value: was.value }).eq("key", DONE_KEY).eq("value", mark);
    throw e;
  } finally { await looking(""); }
}

/** The call's own connection can close any second, so the work runs in a request of its own. */
export async function pokeBoard() {
  if (!process.env.CRON_SECRET || process.env.NODE_ENV !== "production") return;
  const base = (process.env.APP_BASE_URL ?? "https://www.penneyconstruction.build").replace(/\/$/, "");
  const r = await fetch(`${base}/api/cron/schedule-board`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` }, cache: "no-store", signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!r?.ok) console.error("[calls] could not start the board update", r?.status ?? "no answer");
}
