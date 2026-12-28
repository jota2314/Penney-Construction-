"use client";

import { useMemo, useState, useTransition } from "react";
import { Check, ExternalLink, MapPin, PackageX, Truck, Undo2, Warehouse } from "lucide-react";
import { Button } from "@/components/ui/button";
import { mapsLink } from "@/lib/materials/stores";
import type { RunLine, RunLineStatus, RunOrder } from "@/lib/materials/types";
import { cn } from "@/lib/utils";
import { MaterialPicture } from "./material-art";
import { TruckBed } from "./truck-bed";
import styles from "./talk-to-order.module.css";

type Result = Promise<{ error?: string }>;

interface RunBoardProps {
  orders: RunOrder[];
  canApprove: boolean;
  onMark: (lineId: string, status: RunLineStatus) => Result;
  onApprove: (orderId: string) => Result;
  onDeliver: (orderId: string) => Result;
}

interface Stop { key: string; title: string; store: string | null; lines: RunLine[] }

const day = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
const amount = (l: { qty: number; unit: string }) => (l.unit === "each" ? `${l.qty}` : `${l.qty} ${l.unit}`);

/** Rick's day in driving order: the shop, then each store once, then each job. */
export function RunBoard({ orders, canApprove, onMark, onApprove, onDeliver }: RunBoardProps) {
  const [pending, start] = useTransition();
  const [touched, setTouched] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { waiting, active, stops, lines } = useMemo(() => {
    const active = orders.filter((o) => o.status !== "pending");
    const lines = active.flatMap((o) => o.lines);
    const stops = new Map<string, Stop>();
    for (const line of lines) {
      const key = line.source === "shop" ? "shop" : `store:${line.store ?? ""}`;
      const title = line.source === "shop" ? "Penney shop" : line.store ?? "Pick a store";
      if (!stops.has(key)) stops.set(key, { key, title, store: line.source === "store" ? line.store : null, lines: [] });
      stops.get(key)!.lines.push(line);
    }
    const rank = (s: Stop) => (s.key === "shop" ? 0 : s.store ? 1 : 2);
    const sorted = [...stops.values()].sort((a, b) => rank(a) - rank(b) || b.lines.length - a.lines.length);
    stops.get("shop")?.lines.sort((a, b) => (a.bin ?? "~").localeCompare(b.bin ?? "~", undefined, { numeric: true }));
    return { waiting: orders.filter((o) => o.status === "pending"), active, stops: sorted, lines };
  }, [orders]);

  const jobOf = useMemo(() => new Map(orders.map((o) => [o.id, o.job])), [orders]);
  const loaded = lines.filter((l) => l.status === "loaded");
  const open = lines.filter((l) => !l.status).length;

  const run = (id: string, action: () => Result) => {
    setError(null);
    setTouched(id);
    start(async () => {
      const result = await action().catch(() => ({ error: "No signal. That did not save, try again." }));
      if (result.error) setError(result.error);
      setTouched(null);
    });
  };

  if (!orders.length) {
    return (
      <div className="mx-auto w-full max-w-4xl">
        <TruckBed load={[]}>
          <p className={cn(styles.floorText, "absolute inset-x-[17%] bottom-[10%] top-[26%] flex items-center justify-center text-center text-[clamp(1.35rem,5.6vw,3.4rem)] text-white [text-shadow:0_2px_18px_rgb(0_0_0/.8)]")}>Nothing to run</p>
        </TruckBed>
        <p className="mt-4 text-muted-foreground">New orders from the guys and the PMs show up here.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] gap-6 pb-10 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:gap-10">
      <header className="lg:sticky lg:top-0 lg:self-start">
        <TruckBed load={loaded.map((l) => ({ key: l.id, kind: l.kind }))} />
        <p className={cn(styles.floorText, "mt-4 text-3xl")}>
          {open ? `${open} left to load` : lines.length ? "Truck is loaded" : "Nothing approved yet"}
          <span className="mt-1 block font-sans text-base font-normal tracking-normal text-muted-foreground">{lines.length ? `${stops.length} ${stops.length === 1 ? "pickup" : "pickups"}, ${active.length} ${active.length === 1 ? "drop" : "drops"}` : ""}</span>
        </p>
      </header>

      <div className="flex min-w-0 flex-col gap-8">

      {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

      {!!waiting.length && (
        <section>
          <h2 className="mb-2 text-lg font-semibold">Waiting for a PM&apos;s OK</h2>
          <ul className="flex flex-col gap-2">
            {waiting.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed p-3">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="font-medium">{o.job}{o.urgent && <Urgent />}</p>
                  <p className="text-sm text-muted-foreground">{o.requestedBy}: {o.lines.map((l) => `${amount(l)} ${l.name}${l.source === "store" ? "" : " (shop)"}`).join("; ")}</p>
                </div>
                {canApprove && <Button disabled={pending} onClick={() => run(o.id, () => onApprove(o.id))}>{touched === o.id ? "Saving..." : "OK to buy"}</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {stops.map((stop) => {
        const left = stop.lines.filter((l) => !l.status).length;
        return (
          <section key={stop.key} aria-label={stop.title}>
            <div className="mb-2 flex items-center gap-3 border-b pb-2">
              {stop.key === "shop" ? <Warehouse className="h-5 w-5 text-primary" /> : <Truck className="h-5 w-5 text-primary" />}
              <h2 className="min-w-0 flex-1 text-lg font-semibold">{stop.title}</h2>
              {stop.store && <a className="flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline" href={mapsLink(stop.store)} target="_blank" rel="noreferrer">Directions <ExternalLink className="h-3.5 w-3.5" /></a>}
              <span className="text-sm tabular-nums text-muted-foreground">{left ? `${left} left` : "Done"}</span>
            </div>
            <ul className="flex flex-col">
              {stop.lines.map((line) => (
                <li key={line.id} className="flex items-center gap-3 border-b border-border/50 py-2 last:border-0">
                  <button
                    type="button" disabled={pending} aria-pressed={line.status === "loaded"}
                    onClick={() => run(line.id, () => onMark(line.id, line.status ? null : "loaded"))}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <span className="relative shrink-0">
                      <MaterialPicture kind={line.kind} src={line.imageUrl} name={line.name} className={cn("h-20 w-20", line.status && "opacity-40")} />
                      {line.status === "loaded" && <span className="absolute inset-0 flex items-center justify-center"><Check className="h-9 w-9 rounded-full bg-emerald-600 p-1.5 text-white" /></span>}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn("block font-medium leading-snug", line.status === "loaded" && "text-muted-foreground line-through")}><span className="tabular-nums">{amount(line)}</span> {line.name}</span>
                      <span className="block text-sm text-muted-foreground">{[jobOf.get(line.orderId), line.bin && `Bin ${line.bin}`, line.note].filter(Boolean).join(" · ")}</span>
                      {line.status === "short" && <span className="block text-sm font-medium text-destructive">Could not get it</span>}
                    </span>
                  </button>
                  {line.status
                    ? <Button variant="ghost" size="icon" className="h-11 w-11" disabled={pending} aria-label={`Undo ${line.name}`} onClick={() => run(line.id, () => onMark(line.id, null))}><Undo2 className="h-5 w-5" /></Button>
                    : <Button variant="ghost" size="icon" className="h-11 w-11 text-muted-foreground" disabled={pending} aria-label={`Could not get ${line.name}`} title="Could not get it" onClick={() => run(line.id, () => onMark(line.id, "short"))}><PackageX className="h-5 w-5" /></Button>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {!!active.length && (
        <section>
          <h2 className="mb-2 border-b pb-2 text-lg font-semibold">Drop off</h2>
          <ul className="flex flex-col gap-3">
            {active.map((o) => {
              const short = o.lines.filter((l) => l.status === "short").length;
              const got = o.lines.filter((l) => l.status === "loaded").length;
              return (
                <li key={o.id} className="flex flex-wrap items-center gap-3 rounded-xl border p-4">
                  <div className="min-w-0 flex-1 basis-60">
                    <p className="font-semibold">{o.job}{o.urgent && <Urgent />}</p>
                    {o.address && <a href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(o.address)}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-sm font-medium text-primary hover:underline"><MapPin className="h-3.5 w-3.5" />{o.address}</a>}
                    <p className="text-sm text-muted-foreground">{[`For ${o.requestedBy}`, o.neededBy && `needed ${day(o.neededBy)}`, o.dropOff && `leave at: ${o.dropOff}`].filter(Boolean).join(" · ")}</p>
                    <p className="text-sm tabular-nums text-muted-foreground">{got} of {o.lines.length} loaded{short ? `, ${short} short` : ""}</p>
                  </div>
                  <Button disabled={pending || o.status !== "ready"} onClick={() => run(o.id, () => onDeliver(o.id))}>{touched === o.id ? "Saving..." : "Delivered"}</Button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      </div>
    </div>
  );
}

function Urgent() {
  return <span className="ml-2 rounded bg-destructive px-1.5 py-0.5 text-xs font-semibold text-white">Urgent</span>;
}
