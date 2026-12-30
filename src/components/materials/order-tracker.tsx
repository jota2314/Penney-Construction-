"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trackOrder } from "@/lib/materials/track";
import type { RunLine, TrackedOrder } from "@/lib/materials/types";
import { cn } from "@/lib/utils";
import { MaterialPicture } from "./material-art";
import { Road } from "./road";
import styles from "./talk-to-order.module.css";

const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
const amount = (l: { qty: number; unit: string }) => (l.unit === "each" ? `${l.qty}` : `${l.qty} ${l.unit}`);

/** Changes once a minute, so "about 10:40" never goes stale on an open screen. */
const everyMinute = (tick: () => void) => { const t = window.setInterval(tick, 60_000); return () => window.clearInterval(t); };
const minute = () => Math.floor(Date.now() / 60_000);
export function useMinute(): Date { return new Date(useSyncExternalStore(everyMinute, minute, minute) * 60_000); }

export function OrderTracker({ orders, onApprove, onNew }: {
  orders: TrackedOrder[]; onApprove: (id: string) => Promise<{ error?: string }>; onNew: () => void;
}) {
  const now = useMinute();
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const done = (o: TrackedOrder) => ["delivered", "rejected", "cancelled"].includes(o.status);
  const open = orders.filter((o) => !done(o));
  const past = orders.filter(done);

  if (!orders.length) {
    return (
      <div className="mx-auto max-w-2xl py-10 text-center">
        <h2 className={cn(styles.display, "text-3xl")}>No orders yet</h2>
        <p className="mx-auto mt-3 max-w-sm text-pretty text-muted-foreground">Ask Rick for something and you can follow it here until it is done.</p>
        <Button size="lg" className="mt-6 h-14 px-8 text-base" onClick={onNew}>Ask Rick</Button>
      </div>
    );
  }
  const card = (o: TrackedOrder) => (
    <OrderCard key={o.id} order={o} now={now} saving={saving} onApprove={() => {
      setError(null);
      start(async () => { const r = await onApprove(o.id).catch(() => ({ error: "No signal. That did not save, try again." })); if (r.error) setError(r.error); });
    }} />
  );
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-10 pb-10">
      {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      {open.map(card)}
      {!!past.length && (
        <section>
          <h2 className="border-b pb-2 text-lg font-semibold">Last two weeks</h2>
          <ul className="divide-y">{past.map((o) => <PastOrder key={o.id} order={o} now={now} />)}</ul>
        </section>
      )}
    </div>
  );
}

function OrderCard({ order, now, saving, onApprove }: { order: TrackedOrder; now: Date; saving: boolean; onApprove: () => void }) {
  const at = trackOrder(order, now);
  const needsMe = order.canApprove;
  return (
    <article aria-label={`${order.job}, order ${order.number}`}>
      <p className="font-medium text-muted-foreground">{order.toShop && "Pick up at "}{order.job}{!order.mine && `, for ${order.requestedBy}`}</p>
      <h2 className={cn(styles.display, "mt-1 text-[1.9rem] sm:text-4xl")}>{needsMe ? "Needs your OK" : at.headline}</h2>
      <p className="mt-2 text-muted-foreground">{needsMe ? "It has things to buy. OK it and it goes to Rick." : at.detail}</p>
      <div className="mt-5"><Road step={at.step} pickup={order.toShop} /></div>
      <ul className="mt-6 grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-4">
        {order.lines.map((l) => <Item key={l.id} line={l} />)}
      </ul>
      <p className="mt-4 text-sm text-muted-foreground">{[order.number, order.neededBy && `needed ${day(order.neededBy)}`, order.dropOff && `${order.toShop ? "it is at" : "leave it at"}: ${order.dropOff}`, order.urgent && "urgent"].filter(Boolean).join(", ")}</p>
      {needsMe && <Button size="lg" className="mt-4 h-14 w-full text-base" disabled={saving} onClick={onApprove}>{saving ? "Saving..." : "OK to buy"}</Button>}
    </article>
  );
}

function Item({ line }: { line: RunLine }) {
  const where = line.status === "loaded" ? "On the truck" : line.status === "short" ? "Could not get" : line.from ? `At ${line.from.name}` : line.source === "shop" ? "At the shop" : line.store ?? "To buy";
  return (
    <li className="min-w-0">
      <MaterialPicture kind={line.kind} src={line.imageUrl} name={line.name} className={cn("aspect-square w-full", line.status === "short" && "opacity-40")} />
      <p className="mt-1.5 text-sm font-medium leading-snug"><span className="tabular-nums">{amount(line)}</span> {line.name}</p>
      <p className={cn("text-xs", line.status === "loaded" ? "font-medium text-emerald-700 dark:text-emerald-400" : line.status === "short" ? "font-medium text-destructive" : "text-muted-foreground")}>{where}</p>
    </li>
  );
}

function PastOrder({ order, now }: { order: TrackedOrder; now: Date }) {
  const [open, setOpen] = useState(false);
  const at = trackOrder(order, now);
  return (
    <li className="py-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 py-2 text-left">
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{order.toShop && "Pick up at "}{order.job}</span>
          <span className={cn("block text-sm", at.stopped ? "text-destructive" : "text-muted-foreground")}>{at.headline}{at.detail && `. ${at.detail}`}</span>
        </span>
        <ChevronDown className={cn("h-5 w-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && <ul className="grid grid-cols-3 gap-3 pb-4 sm:grid-cols-4">{order.lines.map((l) => <Item key={l.id} line={at.stopped ? { ...l, status: null } : l} />)}</ul>}
    </li>
  );
}
