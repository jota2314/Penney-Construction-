"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import { lightUp } from "./light-up";

export type PhoneWork = { id: string; words: string };
type Ask = { id: string; kind: string; href: string | null; words: string | null; taken_at: string | null; created_at: string };
const FRESH = 12_000;

/** While somebody talks to Max on the phone, he can open a page here or hand the robot work. Only the tab in front answers. */
export function PhoneLink({ onWork }: { onWork: (w: PhoneWork) => void }) {
  const router = useRouter();
  const now = useRef({ router, onWork });
  useEffect(() => { now.current = { router, onWork }; });

  useEffect(() => {
    const db = createClient(), seen = new Set<string>();
    let gone = false, channel: ReturnType<typeof db.channel> | undefined;
    const take = async (a: Ask) => {
      if (gone || seen.has(a.id) || a.taken_at || document.visibilityState !== "visible") return;
      seen.add(a.id);
      // Open on the phone and on the computer: the computer goes first.
      if (matchMedia("(pointer: coarse)").matches) await new Promise((r) => setTimeout(r, 900));
      const { data } = await db.rpc("take_from_phone", { p_id: a.id });
      if (!data || gone) return;
      if (a.kind === "work" && a.words) return now.current.onWork({ id: a.id, words: a.words });
      // The server only writes our own pages. Checked here again so it can never leave the app.
      if (!a.href || !/^\/(?![/\\])/.test(a.href)) return;
      const [href, part] = a.href.split("#");
      if (location.pathname + location.search !== href) now.current.router.push(href);
      lightUp(part ? [`#${part}`] : [], href);
    };
    const missed = async () => {
      if (document.visibilityState !== "visible") return;
      const { data } = await db.from("robot_from_phone").select("id,kind,href,words,taken_at,created_at").is("taken_at", null).gte("created_at", new Date(Date.now() - FRESH).toISOString()).order("created_at").limit(3);
      for (const a of (data ?? []) as Ask[]) void take(a);
    };
    void (async () => {
      const { data } = await db.auth.getSession();
      if (gone || !data.session) return;
      await db.realtime.setAuth(data.session.access_token);
      if (gone) return;
      channel = db.channel(`from-phone-${crypto.randomUUID()}`)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "robot_from_phone" }, (p) => void take(p.new as Ask))
        .subscribe((s) => { if (s === "SUBSCRIBED") void missed(); });
    })();
    document.addEventListener("visibilitychange", missed);
    return () => { gone = true; document.removeEventListener("visibilitychange", missed); if (channel) void db.removeChannel(channel); };
  }, []);
  return null;
}

/** What Max hears back when the robot is through with it. */
export async function tellPhone(id: string, words: string) {
  await createClient().rpc("end_from_phone", { p_id: id, p_result: words });
}
