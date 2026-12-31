"use client";

import { Loader2 } from "lucide-react";
import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { cn } from "@/lib/utils";
import { PenneyBot } from "./penney-bot";
import { saveSpot, saveTuck, useRobotSpot, useRobotTuck, type Tuck } from "./robot-spot";

const EDGE = 8;
/** A resting robot stays this far above the bottom, clear of the phone's bar and its + button. Same as --bar below. */
const restAbove = (phone: boolean) => (phone ? 104 : EDGE);
/** The phone's bar itself; a stripe on the bottom sits right on top of it. */
const PHONE_BAR = 80;
const clamp = (n: number, max: number) => Math.min(Math.max(n, 0), Math.max(max, 0));
const SIZES = "[--bar:104px] [--bot:4.5rem] md:[--bar:8px] md:[--bot:5rem]";

/** Where the robot's left or top edge is, for a saved 0 to 1. In CSS, so it follows the window when that changes size. */
const across = (n: number) => `${EDGE}px + ${n} * (100% - var(--bot) - ${EDGE * 2}px)`;
const down = (n: number) => `${EDGE}px + ${n} * (100% - var(--bot) - ${EDGE}px - var(--bar))`;

/** The small stripe left on the edge. The part to tap is bigger than the part you see. */
const STRIPE: Record<Tuck["side"], { hit: string; bar: string }> = {
  left: { hit: "left-0 h-24 w-8 -translate-y-1/2 justify-start", bar: "h-16 w-2 rounded-r-full group-hover:w-3" },
  right: { hit: "right-0 h-24 w-8 -translate-y-1/2 justify-end", bar: "h-16 w-2 rounded-l-full group-hover:w-3" },
  top: { hit: "top-[env(safe-area-inset-top)] h-8 w-24 -translate-x-1/2 items-start justify-center", bar: "h-2 w-16 rounded-b-full group-hover:h-3" },
  bottom: { hit: "bottom-[calc(4rem+max(1rem,env(safe-area-inset-bottom)))] h-8 w-24 -translate-x-1/2 items-end justify-center md:bottom-0", bar: "h-2 w-16 rounded-t-full group-hover:h-3" },
};
const along = (t: Tuck): CSSProperties => (t.side === "left" || t.side === "right" ? { top: `calc(${down(t.at)} + var(--bot) / 2)` } : { left: `calc(${across(t.at)} + var(--bot) / 2)` });

type Held = { left: number; top: number; tilt: number; tuck: Tuck | null };

/** The robot on the screen. Tap it to talk, drag it anywhere, push it into any edge to tuck it away; its stripe brings it back. */
export function RobotButton({ name, busy, waiting, className }: { name: string; busy: boolean; waiting: boolean; className?: string }) {
  const spot = useRobotSpot();
  const tuck = useRobotTuck();
  const [held, setHeld] = useState<Held | null>(null);
  const [popped, setPopped] = useState(false);
  const grab = useRef<{ id: number; x: number; y: number; dx: number; dy: number; size: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  const pull = useRef<{ x: number; y: number } | null>(null);

  // Something waiting for a yes is never left out of sight.
  if (tuck && !waiting) {
    /** It comes out right beside its stripe. */
    const out = () => {
      saveSpot({ x: tuck.side === "left" ? 0 : tuck.side === "right" ? 1 : tuck.at, y: tuck.side === "top" ? 0 : tuck.side === "bottom" ? 1 : tuck.at });
      setPopped(true);
      saveTuck(null);
    };
    const look = STRIPE[tuck.side];
    return (
      <button
        data-robot="" type="button" aria-label={`Bring back the ${name}`} title="Bring the robot back" onClick={out}
        onPointerDown={(e) => { pull.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { const p = pull.current; if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 14) { pull.current = null; out(); } }}
        onPointerUp={() => { pull.current = null; }} onPointerCancel={() => { pull.current = null; }}
        style={along(tuck)}
        className={cn("group fixed z-40 flex touch-none select-none items-center [-webkit-touch-callout:none]", SIZES, look.hit, className)}
      >
        <span aria-hidden className={cn("block bg-[#FF6200] shadow-[0_0_8px_rgba(0,0,0,0.5)] transition-all", look.bar, busy && "animate-pulse")} />
      </button>
    );
  }

  /** The edge it is being pushed into, if any: a finger at the edge, or the robot well past it. */
  function edgeFor(x: number, y: number, left: number, top: number, size: number): Tuck | null {
    const w = document.documentElement.clientWidth, h = window.innerHeight, phone = window.innerWidth < 768;
    const floor = h - (phone ? PHONE_BAR : 0);
    const past: [Tuck["side"], number][] = [
      ["left", Math.max(-left, size * 0.25 + 24 - x)],
      ["right", Math.max(left + size - w, size * 0.25 + 24 - (w - x))],
      ["top", Math.max(-top, size * 0.25 + 24 - y)],
      ["bottom", Math.max(top + size - floor, size * 0.25 + 24 - (floor - y))],
    ];
    const [side, by] = past.reduce((a, b) => (b[1] > a[1] ? b : a));
    if (by < size * 0.25) return null;
    if (side === "left" || side === "right") { const tall = h - size - EDGE - restAbove(phone); return { side, at: tall > 0 ? clamp(top - EDGE, tall) / tall : 1 }; }
    const wide = w - size - EDGE * 2;
    let from = left;
    // On the phone the + button stands up in the middle of the bar, so the stripe goes to one side of it.
    if (phone && side === "bottom") { const middle = (w - size) / 2; if (Math.abs(from - middle) < 80) from = from < middle ? middle - 80 : middle + 80; }
    return { side, at: wide > 0 ? clamp(from - EDGE, wide) / wide : 1 };
  }
  function press(e: PointerEvent<HTMLButtonElement>) {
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
    const left = e.clientX - g.dx, top = e.clientY - g.dy;
    setHeld({ left, top, tilt: Math.max(-18, Math.min(18, e.movementX * 2)), tuck: edgeFor(e.clientX, e.clientY, left, top, g.size) });
  }
  function drop(e: PointerEvent<HTMLButtonElement>, keep: boolean) {
    const g = grab.current;
    if (!g || g.id !== e.pointerId) return;
    grab.current = null;
    // The click that ends a drag comes right after this; anything later is a real tap or key.
    window.setTimeout(() => { dragged.current = false; }, 0);
    if (g.moved && held && keep) {
      setPopped(false);
      const wide = document.documentElement.clientWidth - g.size - EDGE * 2, tall = window.innerHeight - g.size - EDGE - restAbove(window.innerWidth < 768);
      if (!held.tuck) saveSpot({ x: wide > 0 ? clamp(held.left - EDGE, wide) / wide : 1, y: tall > 0 ? clamp(held.top - EDGE, tall) / tall : 1 });
      saveTuck(held.tuck);
    }
    setHeld(null);
  }

  const edge = held?.tuck;
  return (
    <>
      {edge && (
        <div data-robot="" aria-hidden style={along(edge)} className={cn("pointer-events-none fixed z-[95] flex items-center", SIZES, STRIPE[edge.side].hit)}>
          <span className={cn("block animate-pulse bg-[#FF6200] shadow-[0_0_14px_#FF6200]", STRIPE[edge.side].bar)} />
        </div>
      )}
      <button
        data-robot="" type="button" aria-label={`Talk to the ${name}`} aria-keyshortcuts="Delete" title={`${name}. Drag to move it, or push it into an edge to tuck it away.`}
        onPointerDown={press} onPointerMove={move} onPointerUp={(e) => drop(e, true)} onPointerCancel={(e) => drop(e, false)}
        onContextMenu={(e) => { if (grab.current) e.preventDefault(); }}
        onKeyDown={(e) => { if (e.key === "Delete") saveTuck({ side: "right", at: spot?.y ?? 1 }); }}
        onClick={() => { if (dragged.current) { dragged.current = false; return; } window.dispatchEvent(new CustomEvent("open-ai-chat")); }}
        style={held ? { left: held.left, top: held.top } : spot ? { left: `calc(${across(spot.x)})`, top: `calc(${down(spot.y)})` } : undefined}
        className={cn(
          "fixed z-40 flex h-[var(--bot)] w-[var(--bot)] cursor-grab touch-none select-none items-center justify-center rounded-2xl [-webkit-touch-callout:none]", SIZES,
          !held && !spot && "bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-3 md:bottom-6 md:right-6",
          held && "z-[96] cursor-grabbing",
          popped && !held && "animate-in zoom-in-50 fade-in duration-200 motion-reduce:animate-none",
          className,
        )}
      >
        <span className={cn("block h-full w-full transition-transform duration-200 motion-reduce:transition-none", edge ? "scale-75 opacity-60" : held ? "scale-110" : "hover:-translate-y-1 active:scale-95")}>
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
