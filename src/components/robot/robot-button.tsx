"use client";

import { EyeOff, Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { cn } from "@/lib/utils";
import { PenneyBot } from "./penney-bot";
import { hideRobot, saveSpot, useRobotHidden, useRobotSpot } from "./robot-spot";

const EDGE = 8;
/** The phone's bottom bar stays clear. */
const barHeight = () => (window.innerWidth < 768 ? 104 : EDGE);
const clamp = (n: number, max: number) => Math.min(Math.max(n, 0), Math.max(max, 0));

/** The robot on the screen. Tap it to talk, drag it anywhere, drop it on Hide to put it away (the + menu brings it back). */
export function RobotButton({ name, busy, waiting, className }: { name: string; busy: boolean; waiting: boolean; className?: string }) {
  const spot = useRobotSpot();
  const hidden = useRobotHidden();
  const [held, setHeld] = useState<{ left: number; top: number; tilt: number; overHide: boolean } | null>(null);
  const grab = useRef<{ id: number; x: number; y: number; dx: number; dy: number; size: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  const target = useRef<HTMLDivElement>(null);

  const [told, setTold] = useState(false);
  useEffect(() => {
    if (!told) return;
    const t = window.setTimeout(() => setTold(false), 6000);
    return () => window.clearTimeout(t);
  }, [told]);

  const putAway = () => { hideRobot(true); setTold(true); };
  // Something waiting for a yes is never left out of sight.
  if (hidden && !waiting) return told ? (
    <div data-robot="" role="status" className="fixed bottom-[calc(6.5rem+env(safe-area-inset-bottom))] left-1/2 z-[95] flex w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-xl border bg-background py-1 pl-4 pr-1 text-[15px] text-foreground shadow-xl md:bottom-8">
      Robot hidden. Tap + to bring it back.
      <button type="button" onClick={() => { hideRobot(false); setTold(false); }} className="h-11 shrink-0 rounded-lg px-3 font-semibold text-primary hover:bg-muted">Undo</button>
    </div>
  ) : null;

  function down(e: PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 || grab.current) return;
    const r = e.currentTarget.getBoundingClientRect();
    dragged.current = false;
    grab.current = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, size: e.currentTarget.offsetWidth, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    const g = grab.current;
    if (!g || g.id !== e.pointerId) return;
    if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 8) return;
    g.moved = dragged.current = true;
    const t = target.current?.getBoundingClientRect();
    const overHide = !!t && e.clientX > t.left - 16 && e.clientX < t.right + 16 && e.clientY > t.top - 16 && e.clientY < t.bottom + 16;
    setHeld({
      left: EDGE + clamp(e.clientX - g.dx - EDGE, document.documentElement.clientWidth - g.size - EDGE * 2),
      top: EDGE + clamp(e.clientY - g.dy - EDGE, window.innerHeight - g.size - EDGE * 2),
      tilt: Math.max(-18, Math.min(18, e.movementX * 2)),
      overHide,
    });
  }
  function drop(e: PointerEvent<HTMLButtonElement>, keep: boolean) {
    const g = grab.current;
    if (!g || g.id !== e.pointerId) return;
    grab.current = null;
    // The click that ends a drag comes right after this; anything later is a real tap or key.
    window.setTimeout(() => { dragged.current = false; }, 0);
    if (g.moved && held && keep) {
      if (held.overHide) putAway();
      else {
        const wide = document.documentElement.clientWidth - g.size - EDGE * 2, tall = window.innerHeight - g.size - EDGE - barHeight();
        saveSpot({ x: wide > 0 ? clamp(held.left - EDGE, wide) / wide : 1, y: tall > 0 ? clamp(held.top - EDGE, tall) / tall : 1 });
      }
    }
    setHeld(null);
  }

  return (
    <>
      {held && (
        <div data-robot="" ref={target} className={cn("pointer-events-none fixed bottom-[calc(6.5rem+env(safe-area-inset-bottom))] left-1/2 z-[95] flex h-14 -translate-x-1/2 items-center gap-2 rounded-full border px-6 text-base font-semibold shadow-xl transition-transform md:bottom-8", held.overHide ? "scale-110 border-destructive bg-destructive text-white" : "bg-background text-foreground")}>
          <EyeOff className="h-5 w-5" />Hide
        </div>
      )}
      <button
        data-robot="" type="button" aria-label={`Talk to the ${name}`} aria-keyshortcuts="Delete" title={`${name}. Drag to move or hide it.`}
        onPointerDown={down} onPointerMove={move} onPointerUp={(e) => drop(e, true)} onPointerCancel={(e) => drop(e, false)}
        onContextMenu={(e) => { if (grab.current) e.preventDefault(); }}
        onKeyDown={(e) => { if (e.key === "Delete") putAway(); }}
        onClick={() => { if (dragged.current) { dragged.current = false; return; } window.dispatchEvent(new CustomEvent("open-ai-chat")); }}
        style={held ? { left: held.left, top: held.top } : spot ? {
          left: `calc(${EDGE}px + ${spot.x} * (100% - var(--bot) - ${EDGE * 2}px))`,
          top: `calc(${EDGE}px + ${spot.y} * (100% - var(--bot) - ${EDGE}px - var(--bar)))`,
        } : undefined}
        className={cn(
          "fixed z-40 flex h-[var(--bot)] w-[var(--bot)] cursor-grab touch-none select-none items-center justify-center rounded-2xl [--bar:104px] [--bot:4.5rem] [-webkit-touch-callout:none] md:[--bar:8px] md:[--bot:5rem]",
          !held && !spot && "bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-3 md:bottom-6 md:right-6",
          held && "z-[96] cursor-grabbing",
          className,
        )}
      >
        <span className={cn("block h-full w-full transition-transform duration-200 motion-reduce:transition-none", held?.overHide ? "scale-75 opacity-60" : held ? "scale-110" : "hover:-translate-y-1 active:scale-95")}>
          <span className="block h-full w-full transition-transform duration-200 motion-reduce:!transform-none" style={{ transform: `rotate(${held?.tilt ?? 0}deg)` }}>
            <PenneyBot className="pointer-events-none h-full w-full drop-shadow-[0_4px_8px_rgba(0,0,0,0.45)]" />
          </span>
        </span>
        {busy && <span aria-hidden className="absolute -left-1 bottom-0 grid h-6 w-6 place-items-center rounded-full bg-background text-[#FF6200] shadow"><Loader2 className="h-4 w-4 animate-spin" /></span>}
        {waiting && <span className="absolute -right-0.5 -top-0.5 h-4 w-4 rounded-full bg-destructive ring-2 ring-background"><span className="sr-only">Waiting for your yes</span></span>}
      </button>
    </>
  );
}
