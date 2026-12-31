"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { getBoardStamp } from "@/lib/actions/board-live";
import { cn } from "@/lib/utils";

const LOOK_MS = 6000;

/** Someone is dragging, saving or picking days: don't change the board under their hand. */
const handsOn = () => !!document.querySelector("[data-board-hands='on']");

/**
 * Keeps the board live. It looks for a change every few seconds and loads the
 * board again only when there is one. Says so, and says when it can't.
 */
export function BoardLive({ stamp = getBoardStamp }: { stamp?: typeof getBoardStamp }) {
  const router = useRouter();
  const [ok, setOk] = useState<boolean | null>(null);
  const [loading, startLoad] = useTransition();
  const seen = useRef<string | null>(null), looking = useRef(false), misses = useRef(0);

  useEffect(() => {
    const look = async () => {
      if (document.hidden || looking.current) return;
      looking.current = true;
      try {
        const now = await stamp().catch(() => null);
        if (!now) { misses.current += 1; if (misses.current > 1) setOk(false); return; }
        misses.current = 0;
        setOk(true);
        if (seen.current === now) return;
        if (seen.current !== null) {
          if (handsOn()) return; // still different next time, so it loads then
          startLoad(() => router.refresh());
        }
        seen.current = now;
      } finally { looking.current = false; }
    };
    const first = setTimeout(look, 0), timer = setInterval(look, LOOK_MS);
    // Back on this tab after a while: load once, whatever happened meanwhile.
    const back = () => { if (!document.hidden) void look(); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    return () => { clearTimeout(first); clearInterval(timer); document.removeEventListener("visibilitychange", back); window.removeEventListener("online", back); };
  }, [router, stamp]);

  return (
    <span role="status" title={ok !== false ? "Changes show here by themselves in a few seconds" : "Can't reach the app right now. It keeps trying."}
      className={cn("inline-flex h-8 items-center gap-1.5 px-1 text-xs font-medium", ok === null ? "text-muted-foreground" : ok ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400")}>
      <span className={cn("h-2 w-2 rounded-full bg-current", loading && "animate-ping")} aria-hidden />
      {ok === null ? "Connecting" : ok ? "Live" : "Not live, trying again"}
    </span>
  );
}
