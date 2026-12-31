"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Phone, PhoneIncoming, Play, Plug } from "lucide-react";
import { PenneyBot } from "@/components/robot/penney-bot";
import { Switchboard, Wave } from "@/components/calls/switchboard";
import { getAgentNow, type AgentDid, type AgentNow } from "@/lib/actions/schedule-agent";
import { cn } from "@/lib/utils";
import css from "./board-agent.module.css";

/**
 * The scheduling agent's own spot on the Job Board. He sits at his desk, and
 * walks to a job's row when he is really on the phone about it, going over it,
 * or has just changed it. Nothing he does here is made up for show: no news,
 * no walking.
 */
const BUSY_MS = 3000, QUIET_MS = 15_000, STOP_MS = 3400, SIZE = 68;
interface Stop { projectId: string; text: string; kind: "phone" | "look" | "plan" | "call" }

const hourWord = (h: number) => `${h % 12 || 12}:05 ${h < 12 ? "AM" : "PM"}`;
const dayWord = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
/** The row for a job, if it is on the screen right now. */
function rowOf(projectId: string): DOMRect | null {
  for (const el of document.querySelectorAll(`[data-job="${CSS.escape(projectId)}"]`)) {
    const r = el.getBoundingClientRect();
    if (r.height && r.top > 150 && r.top < window.innerHeight - 50) return r;
  }
  return null;
}
const rowsOnScreen = () => [...new Set([...document.querySelectorAll<HTMLElement>("[data-job]")].map((e) => e.dataset.job!))].filter(rowOf);

export function BoardAgent({ source = getAgentNow }: { source?: typeof getAgentNow }) {
  const router = useRouter();
  const [now, setNow] = useState<AgentNow | null>(null);
  const [stop, setStop] = useState<Stop | null>(null);
  const [replay, setReplay] = useState<Stop[]>([]);
  const [beat, setBeat] = useState(0);
  const [open, setOpen] = useState(false);
  const seen = useRef<Set<string> | null>(null), desk = useRef<HTMLDivElement>(null), walker = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (document.hidden) return;
    const n = await source().catch(() => null);
    if (!n) return;
    const fresh: AgentDid[] = seen.current ? n.did.filter((d) => !seen.current!.has(d.id)) : [];
    seen.current = new Set(n.did.map((d) => d.id));
    setNow(n);
    if (!fresh.length) return;
    setReplay((q) => [...q, ...fresh.reverse().map((d) => ({ projectId: d.projectId, text: d.text, kind: d.kind }))].slice(-12));
    // The rows he just changed should show it too.
    if (fresh.some((d) => d.kind === "plan")) router.refresh();
  }, [router, source]);

  const busy = !!now && (now.live.length > 0 || now.looking);
  useEffect(() => {
    const first = setTimeout(load, 0), t = setInterval(load, busy ? BUSY_MS : QUIET_MS);
    document.addEventListener("visibilitychange", load);
    return () => { clearTimeout(first); clearInterval(t); document.removeEventListener("visibilitychange", load); };
  }, [load, busy]);

  // One step at a time: news first, then the phone, then going over the jobs, then back to his desk.
  const active = busy || replay.length > 0 || !!stop;
  useEffect(() => {
    if (!active) return;
    const t = setTimeout(() => {
      setBeat((b) => b + 1);
      // On the phone he stays at the cords. News waits until he hangs up.
      if (replay.length && !now?.live.length) { setStop(replay[0]); return setReplay((q) => q.slice(1)); }
      const calls = (now?.live ?? []).flatMap((c) => c.projectIds.slice(0, 1).map((projectId): Stop => ({ projectId, kind: "phone", text: c.ringing ? `Calling ${c.name}` : `Talking to ${c.name}` })));
      if (calls.length) return setStop(calls[beat % calls.length]);
      const rows = now?.looking ? rowsOnScreen() : [];
      setStop(rows.length ? { projectId: rows[beat % rows.length], kind: "look", text: "Checking this one" } : null);
    }, stop ? STOP_MS : 150);
    return () => clearTimeout(t);
  }, [active, beat, now, replay, stop]);

  // He follows the row if the board scrolls, and goes home when the row is off the screen.
  useEffect(() => {
    let frame = 0;
    const place = () => {
      frame = 0;
      const el = walker.current, home = (desk.current?.closest("section")?.querySelector("[data-bot-home]") ?? desk.current)?.getBoundingClientRect();
      if (!el || !home) return;
      const row = stop && stop.kind !== "phone" ? rowOf(stop.projectId) : null;
      const x = row ? Math.min(row.right, window.innerWidth) - SIZE - 14 : home.left, y = row ? row.top + Math.min(row.height / 2, 52) - SIZE / 2 : home.top;
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      el.dataset.out = row ? "yes" : "no";
    };
    const later = () => { frame ||= requestAnimationFrame(place); };
    place();
    window.addEventListener("scroll", later, true);
    window.addEventListener("resize", later);
    const watch = new ResizeObserver(later);
    if (desk.current) watch.observe(desk.current);
    // Buttons above him load late and push his desk down.
    const above = desk.current?.closest("section")?.previousElementSibling;
    if (above) watch.observe(above);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", later, true); window.removeEventListener("resize", later); watch.disconnect(); };
  }, [stop, now, open]);

  // Light up the row he is standing on.
  useEffect(() => {
    if (!stop) return;
    const els = [...document.querySelectorAll(`[data-job="${CSS.escape(stop.projectId)}"]`)];
    els.forEach((e) => e.classList.add(css.lit));
    return () => els.forEach((e) => e.classList.remove(css.lit));
  }, [stop]);

  if (!now) return null;
  const call = now.live.find((c) => !c.ringing) ?? now.live[0], last = now.did[0];
  const status = call
    ? `${call.ringing ? (call.calledIn ? "Picking up for" : "Calling") : "On the phone with"} ${call.name}${call.jobs.length ? ` about ${call.jobs.join(", ")}` : ""}`
    : now.looking ? "Going over every job" : now.mode === "off" ? "Off" : `Max checks again ${now.next.date === now.today ? "" : `${dayWord(now.next.date)} `}at ${hourWord(now.next.hour)}`;
  const more = now.live.length - 1, cords = now.people.length > 0 && (open || now.live.length > 0), out = !!stop && stop.kind !== "phone";

  return (
    <section aria-label="Scheduling agent" className={cn("shrink-0 rounded-xl border bg-card px-3 py-1", call ? "border-primary/60" : "border-border")}>
      <div className="flex min-h-[68px] items-center gap-3">
      <div ref={desk} aria-hidden className={cn("h-[68px] shrink-0", cords ? "w-0" : "w-[68px]")} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-semibold" aria-live="polite">
          {call && !call.ringing && <Wave className="hidden shrink-0 text-primary sm:inline-flex" />}
          {call?.ringing && (call.calledIn ? <PhoneIncoming className="h-4 w-4 shrink-0 text-primary" aria-hidden /> : <Phone className="h-4 w-4 shrink-0 text-primary" aria-hidden />)}
          <span className="line-clamp-3 sm:line-clamp-2">{status}{more > 0 && `, and ${more} more`}</span>
        </p>
        <p className="line-clamp-1 text-xs sm:line-clamp-2 text-muted-foreground">
          {last ? `${last.time}, ${last.job}: ${last.text}` : now.mode === "jorge" ? "Only calling Jorge for now" : "Nothing new yet today"}
        </p>
      </div>
      {now.people.length > 0 && !call && (
        <button type="button" aria-expanded={open} aria-label="Who he called today" onClick={() => setOpen(!open)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-xs font-medium hover:bg-muted sm:h-9 sm:w-auto sm:px-3">
          <Plug className="h-4 w-4 sm:hidden" aria-hidden /><span className="hidden sm:inline">{open ? "Close" : "Who he called"}</span>
        </button>
      )}
      {now.did.length > 0 && !call && (
        <button
          type="button" aria-label="Show me what you did" disabled={replay.length > 0}
          onClick={() => setReplay(now.did.slice(0, 10).reverse().filter((d) => rowOf(d.projectId)).map((d) => ({ projectId: d.projectId, text: d.text, kind: d.kind })))}
          className="flex h-11 w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg sm:w-auto sm:px-3 text-xs font-medium hover:bg-muted disabled:opacity-50 sm:h-9"
        >
          <Play className="h-3.5 w-3.5" aria-hidden /><span className="hidden sm:inline">Show me what you did</span>
        </button>
      )}
      {now.boss && <Link href="/board/calls" aria-label="Calls" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border text-xs font-medium hover:bg-muted sm:h-9 sm:w-auto sm:px-3"><Phone className="h-4 w-4 sm:hidden" aria-hidden /><span className="hidden sm:inline">Calls</span></Link>}

      </div>
      {cords && <div className="pb-4 pt-1"><Switchboard calls={now.people} looking={now.looking} away={out} picked={null} onPick={() => { if (now.boss) router.push("/board/calls"); }} /></div>}

      <div ref={walker} aria-hidden className={cn(css.walker, "group pointer-events-none fixed left-0 top-0 z-30 h-[68px] w-[68px]", cords && !out && "opacity-0")}>
        <PenneyBot className={cn("h-full w-full drop-shadow-lg", css.bob, (out || now.looking) && css.busy)} />
        {stop && out && (
          <span className="absolute right-full top-2 mr-1 hidden w-max max-w-[210px] rounded-2xl rounded-br-sm bg-primary px-3 py-1.5 text-xs font-semibold leading-snug text-primary-foreground shadow-lg group-data-[out=yes]:block">
            {stop.text}
          </span>
        )}
      </div>
    </section>
  );
}
