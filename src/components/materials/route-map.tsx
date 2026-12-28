"use client";

import { useEffect, useRef, useState } from "react";
import type { Place } from "@/lib/materials/stores";
import { cn } from "@/lib/utils";
import styles from "./talk-to-order.module.css";

const TILE = 256;
const PAD = 38;

const project = (p: Place, zoom: number) => {
  const size = TILE * 2 ** zoom;
  const s = Math.sin((p.lat * Math.PI) / 180);
  return { x: ((p.lng + 180) / 360) * size, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size };
};

/** The whole run at a glance: numbered stops on OpenStreetMap. Turn by turn happens in the phone's own maps. */
export function RouteMap({ from, stops, active, onPick }: {
  from: Place; stops: { key: string; n: number; title: string; place: Place; job: boolean }[]; active: string | null; onPick: (key: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const watch = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);

  let body: React.ReactNode = null;
  if (size && size.w > 0) {
    const places = [from, ...stops.map((s) => s.place)];
    let zoom = 14;
    const span = (z: number) => {
      const all = places.map((p) => project(p, z));
      const xs = all.map((p) => p.x); const ys = all.map((p) => p.y);
      return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    };
    while (zoom > 7 && (span(zoom).x1 - span(zoom).x0 > size.w - PAD * 2 || span(zoom).y1 - span(zoom).y0 > size.h - PAD * 2)) zoom--;
    const b = span(zoom);
    const left = (b.x0 + b.x1) / 2 - size.w / 2;
    const top = (b.y0 + b.y1) / 2 - size.h / 2;
    const at = (p: Place) => { const q = project(p, zoom); return { x: q.x - left, y: q.y - top }; };
    const tiles: { x: number; y: number }[] = [];
    for (let x = Math.floor(left / TILE); x * TILE < left + size.w; x++) for (let y = Math.floor(top / TILE); y * TILE < top + size.h; y++) tiles.push({ x, y });
    body = (
      <>
        <div className={cn(styles.tiles, "absolute inset-0")}>
          {tiles.map((t) => (
            // Map squares: fixed size, straight from OpenStreetMap.
            // eslint-disable-next-line @next/next/no-img-element
            <img key={`${zoom}/${t.x}/${t.y}`} src={`https://tile.openstreetmap.org/${zoom}/${t.x}/${t.y}.png`} alt="" draggable={false} referrerPolicy="strict-origin-when-cross-origin"
              className="absolute max-w-none" style={{ left: t.x * TILE - left, top: t.y * TILE - top, width: TILE, height: TILE }} />
          ))}
        </div>
        <svg className="absolute inset-0 h-full w-full" aria-hidden="true">
          <polyline points={places.map((p) => { const q = at(p); return `${q.x},${q.y}`; }).join(" ")} fill="none" stroke="var(--primary)" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
        <span className="absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-neutral-900" style={{ left: at(from).x, top: at(from).y }} title="You start here" />
        {stops.map((s) => (
          <button
            key={s.key} type="button" onClick={() => onPick(s.key)} aria-label={`Stop ${s.n}, ${s.title}`}
            className={cn("absolute flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center text-sm font-bold tabular-nums text-white ring-2 ring-white",
              s.job ? "rounded-full bg-neutral-900" : "rounded-md bg-primary", active === s.key && "z-10 ring-4")}
            style={{ left: at(s.place).x, top: at(s.place).y }}
          >{s.n}</button>
        ))}
      </>
    );
  }
  return (
    <div>
      <div ref={box} className="relative h-64 w-full overflow-hidden rounded-lg bg-muted lg:h-[26rem]">{body}</div>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-[3px] bg-primary" />Pick up</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-neutral-900 dark:ring-1 dark:ring-white" />Drop off</span>
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="ml-auto">Map © OpenStreetMap</a>
      </p>
    </div>
  );
}
