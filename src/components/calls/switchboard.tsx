"use client";

import { useEffect, useRef, useState } from "react";
import { PenneyBot } from "@/components/robot/penney-bot";
import type { CallView } from "@/lib/actions/schedule-calls";
import { cn } from "@/lib/utils";
import { kindOf, stateOf, type Kind } from "./call-state";
import css from "./schedule-calls.module.css";

const CORD: Record<Kind, string> = {
  live: "stroke-primary", ring: "stroke-primary/50", good: "stroke-emerald-600 dark:stroke-emerald-500",
  missed: "stroke-foreground/20", bad: "stroke-destructive/60",
};
const FACE: Record<Kind, string> = {
  live: "bg-primary text-primary-foreground", ring: "bg-card text-foreground ring-2 ring-primary/60",
  good: "bg-emerald-600 text-white", missed: "bg-muted text-muted-foreground", bad: "bg-destructive/15 text-destructive",
};
const WORD: Record<Kind, string> = {
  live: "font-semibold text-primary", ring: "text-foreground", good: "text-emerald-700 dark:text-emerald-400", missed: "text-muted-foreground", bad: "text-destructive",
};
const initials = (n: string) => n.replace(/\(.*?\)/g, "").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

export function Wave({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("inline-flex h-4 items-center gap-[3px]", className)}>
      {[0, 220, 90, 340, 160].map((d) => <span key={d} className={cn(css.bar, "h-full w-[3px] rounded-full bg-current")} style={{ animationDelay: `-${d}ms` }} />)}
    </span>
  );
}

export function Switchboard({ calls, looking, away = false, picked, onPick }: { calls: CallView[]; looking: boolean; away?: boolean; picked: string | null; onPick: (id: string) => void }) {
  const board = useRef<HTMLDivElement>(null), bot = useRef<HTMLDivElement>(null);
  const [cords, setCords] = useState<Record<string, { d: string; x: number; y: number; loose: boolean }>>({});
  const shape = calls.map((c) => `${c.id}${kindOf(c)}`).join();

  useEffect(() => {
    const el = board.current;
    if (!el) return;
    const draw = () => {
      const from = bot.current?.getBoundingClientRect(), at = el.getBoundingClientRect();
      if (!from) return;
      const x0 = from.left + from.width / 2 - at.left, y0 = from.bottom - at.top - 14, next: typeof cords = {};
      el.querySelectorAll<HTMLElement>("[data-call]").forEach((n) => {
        const r = n.getBoundingClientRect(), loose = n.dataset.loose === "true";
        const x = r.left + r.width / 2 - at.left, y = r.top - at.top - (loose ? 20 : 0), drop = (y - y0) * 0.62;
        next[n.dataset.call!] = { d: `M${x0} ${y0} C${x0} ${y0 + drop} ${x} ${y - drop} ${x} ${y}`, x, y, loose };
      });
      setCords(next);
    };
    const watch = new ResizeObserver(draw);
    watch.observe(el);
    return () => watch.disconnect();
  }, [shape]);

  // Lit cords last, so they sit on top.
  const order = { missed: 0, bad: 1, good: 2, ring: 3, live: 4 };
  const layered = [...calls].sort((a, b) => order[kindOf(a)] - order[kindOf(b)]);
  return (
    <div ref={board} className="relative">
      <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
        {layered.map((c) => {
          const cord = cords[c.id], k = kindOf(c);
          if (!cord) return null;
          const { d, x, y } = cord;
          return (
            <g key={c.id}>
              <path d={d} className={cn(css.cord, CORD[k])} strokeWidth={k === "live" ? 6 : 4} />
              {k === "live" && <path d={d} className={cn(css.cord, css.current, "stroke-white")} strokeWidth={3} />}
              {k === "ring" && <path d={d} className={cn(css.cord, css.ring, "stroke-primary")} strokeWidth={4} />}
              {cord.loose && <path d={`M${x - 5} ${y + 1}h10v6h-10zM${x - 3} ${y + 9}v3M${x + 3} ${y + 9}v3`} className={CORD[k]} fill="none" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />}
            </g>
          );
        })}
      </svg>
      <div ref={bot} data-bot-home className={cn("relative mx-auto w-32 sm:w-40", away && "opacity-0")}><PenneyBot className={cn("h-auto w-full", looking && css.shake)} /></div>
      <ul className={cn("relative mt-16 grid gap-x-2 gap-y-10 sm:mt-24", calls.length > 4 ? "grid-cols-4 lg:grid-cols-8" : "grid-cols-4")}>
        {calls.map((c) => {
          const k = kindOf(c);
          return (
            <li key={c.id} className="min-w-0">
              <button type="button" onClick={() => onPick(c.id)} aria-pressed={picked === c.id}
                className="group flex w-full flex-col items-center gap-2 rounded-lg pb-1 text-center outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span data-call={c.id} data-loose={k === "missed" || k === "bad"}
                  className={cn("flex h-14 w-14 items-center justify-center rounded-2xl text-lg font-bold transition-transform group-hover:-translate-y-0.5 sm:h-16 sm:w-16", FACE[k], picked === c.id && "outline-2 outline-offset-4 outline-foreground/70")}>
                  {k === "live" ? <Wave className="h-6" /> : <span className={cn(k === "ring" && css.shake)}>{initials(c.person_name)}</span>}
                </span>
                <span className="w-full bg-card">
                  <span className="block truncate text-sm font-semibold">{c.person_name.replace(/\s*\(.*?\)/, "").split(/\s+/)[0]}</span>
                  <span className={cn("block text-xs leading-tight", WORD[k])}>{stateOf(c)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
