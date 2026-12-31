import "server-only";
import { JORGE_EMAILS } from "@/lib/auth/role-access";
import type { createAdminClient } from "@/lib/supabase/admin";
import { computerBrief, type PastWork } from "./computer-words";
import type { CallRow } from "./log";
import type { Before } from "./main-words";

type Admin = ReturnType<typeof createAdminClient>;
const WATCH = 3_000, ALIVE = 60_000, DAY = 86_400_000;
type Work = PastWork & { id: string; session: string | null; created_at: string; told_at: string | null; call_id: string };
const FIELDS = "id,words,status,said,session,created_at,told_at,call_id";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Jorge only, and only when the phone company vouches that it is his phone (Jorge, 12/31: no PIN, "as long as you know who's me"). */
export async function takeComputer(admin: Admin, row: CallRow, news: string[]) {
  const me = row.can_do?.profileId;
  if (!row.can_do?.sure || !me) return undefined;
  const { data: p } = await admin.from("profiles").select("email").eq("id", me).maybeSingle();
  if (!p || !JORGE_EMAILS.includes(String(p.email ?? "").toLowerCase())) return undefined;
  const alive = async () => {
    const { data } = await admin.from("computer_helper").select("seen_at").eq("id", "jorge").maybeSingle();
    return !!data && Date.now() - Date.parse(data.seen_at as string) < ALIVE;
  };
  const lately = async () => {
    const { data, error } = await admin.from("computer_work").select(FIELDS).eq("for_id", me).gte("created_at", new Date(Date.now() - DAY).toISOString()).order("created_at", { ascending: false }).limit(8);
    if (error) throw new Error(error.message);
    return (data ?? []) as Work[];
  };
  const told = (ids: string[]) => (ids.length ? admin.from("computer_work").update({ told_at: new Date().toISOString() }).in("id", ids).is("told_at", null).select("id") : Promise.resolve({ data: [], error: null }));
  const [on, past] = await Promise.all([alive().catch(() => false), lately().catch(() => [] as Work[])]);
  // Only what he has not heard, and what still waits for him.
  const open = past.filter((w) => !w.told_at || w.status === "needs_yes").slice(0, 4);
  await told(open.filter((w) => w.status !== "new" && w.status !== "working").map((w) => w.id));

  let over = false, session: string | null = null, watching = false, asked: { id: string; heard: number } | null = null;
  async function watch() {
    if (watching) return;
    watching = true;
    try {
      while (!over) {
        await wait(WATCH);
        const mine = (await lately().catch(() => null))?.filter((w) => !w.told_at);
        if (!mine) continue;
        for (const w of mine.filter((x) => x.status !== "new" && x.status !== "working")) {
          if (over) return;
          if (!(await told([w.id])).data?.length) continue;
          news.push(w.status === "needs_yes" ? `Jorge's computer needs his yes. Tell him this and ask: ${w.said}` : w.status === "done" ? `Jorge's computer is done. It said: ${w.said}` : `Jorge's computer could not finish. ${w.said}`);
        }
        if (!mine.some((x) => x.status === "new" || x.status === "working")) return;
      }
    } finally { watching = false; }
  }
  if (open.some((w) => w.status === "new" || w.status === "working")) void watch();

  return {
    brief: computerBrief(on, open),
    finish: () => { over = true; },
    /** The last call before this one, if it was today, so he never has to start over. */
    async before(): Promise<Before | null> {
      const { data } = await admin.from("schedule_calls").select("created_at,transcript").eq("person_key", row.person_key).neq("id", row.id).gte("created_at", new Date(Date.now() - DAY / 2).toISOString()).order("created_at", { ascending: false }).limit(5);
      const last = (data ?? []).find((c) => ((c.transcript as Before["turns"] | null) ?? []).length > 2);
      return last ? { when: `${Math.max(1, Math.round((Date.now() - Date.parse(last.created_at as string)) / 60_000))} minutes ago`, turns: (last.transcript as Before["turns"]).slice(-24).map((t) => ({ by: t.by, text: t.text.slice(0, 400) })) } : null;
    },
    /** heard: how many times he has spoken so far. */
    async run(input: unknown, heard: number): Promise<string> {
      const i = (input ?? {}) as { work?: unknown; yes?: unknown }, words = typeof i.work === "string" ? i.work.trim().slice(0, 3000) : "";
      try {
        const add: Record<string, unknown> = { call_id: row.id, for_id: me };
        if (i.yes === true) {
          const waits = (await lately()).find((w) => w.status === "needs_yes");
          if (!waits) return "Nothing on the computer is waiting for a yes.";
          // He has to hear it, then answer. Until both happened nothing goes.
          if (asked?.id !== waits.id || heard <= asked.heard) {
            if (asked?.id !== waits.id) asked = { id: waits.id, heard };
            return `NOT YET. Tell him exactly what it wants to do, then wait for his answer: ${waits.said} When he says yes, use my_computer with yes true again.`;
          }
          if (!(await alive())) return "His computer is not connected right now, so it can't go on. Tell him.";
          const { data: mine } = await admin.from("computer_work").update({ status: "done" }).eq("id", waits.id).eq("status", "needs_yes").select("id");
          if (!mine?.length) return "That one was already answered.";
          asked = null;
          Object.assign(add, { words: `Jorge heard it and said yes. Do exactly the step you asked about, with the same input.${words ? ` He added: ${words}` : ""}`, resume: waits.session, yes_to: waits.id });
        } else {
          if (words.length < 5) return "Say in work what he wants done.";
          if (!(await alive())) return "His computer is not connected: it is off, asleep or signed out. Nothing was started. Tell him, and offer what you can do without it.";
          session ??= (await lately()).find((w) => w.call_id === row.id && w.session)?.session ?? null;
          Object.assign(add, { words, resume: session });
        }
        const { error } = await admin.from("computer_work").insert(add);
        if (error) throw new Error(error.message);
        void watch();
        return "His computer has it and is working. It takes a few minutes. Say so in a few words, if you have not. You'll hear here when it's done, or call him back if he hangs up. Go on talking.";
      } catch (e) {
        console.error("[calls] computer", e instanceof Error ? e.message.slice(0, 200) : "unknown");
        return "That did not reach his computer, something broke on our end. Tell him straight.";
      }
    },
  };
}
