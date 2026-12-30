"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, Navigation, PackageX, Plus, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { buildStops, isForToday, planRoute, type ExtraStop, type PlannedStop } from "@/lib/materials/route";
import { driveLink, SHOP, STORES, type Place } from "@/lib/materials/stores";
import type { RunLine, RunLineStatus, RunOrder } from "@/lib/materials/types";
import { cn } from "@/lib/utils";
import { MaterialPicture } from "./material-art";
import { useMinute } from "./order-tracker";
import { RouteMap } from "./route-map";
import styles from "./talk-to-order.module.css";

type Result = Promise<{ error?: string }>;

interface RunBoardProps {
  orders: RunOrder[];
  /** Places Rick can add by hand. */
  sites: ExtraStop[];
  /** Today and tomorrow, Boston time. */
  today: string;
  tomorrow: string;
  onMark: (lineId: string, status: RunLineStatus) => Result;
  onApprove: (orderId: string) => Result;
  onDeliver: (orderId: string) => Result;
  onStart: (stops: { orderId: string; minutes: number | null }[]) => Result;
}

/** What Rick changed about today's route. Kept on his phone, gone tomorrow. */
interface Plan {
  day: string;
  order: string[] | null;
  branches: Record<string, string>;
  extras: ExtraStop[];
  pulled: string[];
  at: Place | null;
}
const SAVED = "penney-ricks-run";
const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const amount = (l: { qty: number; unit: string }) => (l.unit === "each" ? `${l.qty}` : `${l.qty} ${l.unit}`);
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function RunBoard({ orders, sites, today, tomorrow, onMark, onApprove, onDeliver, onStart }: RunBoardProps) {
  const [saving, start] = useTransition();
  const [touched, setTouched] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<Plan>({ day: today, order: null, branches: {}, extras: [], pulled: [], at: null });
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const restored = useRef(false);
  const now = useMinute();

  useEffect(() => {
    if (!restored.current) {
      restored.current = true;
      try {
        const saved = JSON.parse(localStorage.getItem(SAVED) ?? "null") as Plan | null;
        if (saved?.day === today) queueMicrotask(() => setPlan(saved));
      } catch { /* a bad save is the same as no save */ }
      return;
    }
    try { localStorage.setItem(SAVED, JSON.stringify(plan)); } catch { /* private mode */ }
  }, [plan, today]);

  const { waiting, going, later, route, done } = useMemo(() => {
    const active = orders.filter((o) => o.status !== "pending");
    const now = (o: RunOrder) => isForToday(o, tomorrow) || plan.pulled.includes(o.id);
    const going = active.filter(now);
    const stops = buildStops(going, plan.extras);
    return {
      waiting: orders.filter((o) => o.status === "pending"), going, later: active.filter((o) => !now(o)),
      route: planRoute(stops, { from: plan.at ?? SHOP, manual: plan.order, branches: plan.branches }),
      done: stops.filter((s) => s.done),
    };
  }, [orders, plan, tomorrow]);

  const jobOf = useMemo(() => new Map(orders.map((o) => [o.id, o.toShop ? "the shop" : o.job])), [orders]);
  const open = picked === "none" ? null : route.some((s) => s.key === picked) ? picked : route[0]?.key ?? null;
  const drops = route.flatMap((s) => s.orders.map((o) => ({ orderId: o.id, minutes: s.arrive })));
  const out = going.some((o) => o.outAt);
  const unsaid = going.some((o) => !o.outAt);
  const last = route.at(-1);
  const clock = (minutes: number) => new Date(now.getTime() + minutes * 60_000).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });

  const run = (id: string, action: () => Result, after?: () => void) => {
    setError(null);
    setTouched(id);
    start(async () => {
      const result = await action().catch(() => ({ error: "No signal. That did not save, try again." }));
      if (result.error) setError(result.error); else after?.();
      setTouched(null);
    });
  };
  const move = (index: number, by: number) => {
    const keys = route.map((s) => s.key);
    [keys[index], keys[index + by]] = [keys[index + by], keys[index]];
    setPlan((p) => ({ ...p, order: keys }));
  };
  const finish = (stop: PlannedStop) => { setPicked(null); if (stop.place) setPlan((p) => ({ ...p, at: stop.place })); };
  const mark = (stop: PlannedStop, line: RunLine, status: RunLineStatus) => {
    const closes = !!status && stop.lines.every((l) => l.id === line.id || l.status);
    run(line.id, () => onMark(line.id, status), closes ? () => finish(stop) : undefined);
  };
  const deliver = (stop: PlannedStop, order: RunOrder) =>
    run(order.id, () => onDeliver(order.id), stop.orders.length === 1 ? () => finish(stop) : undefined);

  return (
    <div className="flex flex-col gap-10 pb-10">
      {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-2 lg:gap-12">
        <section className="lg:sticky lg:top-0 lg:self-start">
          <h2 className={cn(styles.display, "text-[2.1rem] sm:text-5xl")}>
            {!route.length ? (going.length || done.length ? "Run is done" : "Nothing to run today") : out ? `Next: ${route[0].title}` : count(route.length, "stop")}
          </h2>
          <p className="mt-2 text-muted-foreground">
            {!route.length
              ? "New orders show up here as soon as they are OK'd."
              : [last?.arrive != null && `Last stop about ${clock(last.arrive)}${out ? "" : " if you leave now"}`, plan.order ? "your order" : "shortest way around"].filter(Boolean).join(", ")}
          </p>
          {!!route.length && (
            <>
              <div className="mt-5">
                <RouteMap
                  from={plan.at ?? SHOP} active={open} onPick={setPicked}
                  stops={route.flatMap((s, i) => (s.place ? [{ key: s.key, n: i + 1, title: s.title, place: s.place, job: s.kind === "job" || s.kind === "back" }] : []))}
                />
              </div>
              <div className="mt-4 flex gap-2">
                {!!drops.length && (unsaid || out) && (
                  <Button size="lg" variant={unsaid ? "default" : "outline"} className="h-14 flex-1 text-base" disabled={saving} onClick={() => run("start", () => onStart(drops))}>
                    {touched === "start" ? "Telling them..." : unsaid ? "Start run and tell everybody" : "Update their times"}
                  </Button>
                )}
                {plan.order && <Button size="lg" variant="outline" className="h-14" onClick={() => setPlan((p) => ({ ...p, order: null }))}>Shortest</Button>}
              </div>
            </>
          )}
        </section>

        <section>
          <ol className="flex flex-col">
            {route.map((stop, i) => (
              <StopRow
                key={stop.key} stop={stop} n={i + 1} open={open === stop.key} saving={saving} touched={touched} jobOf={jobOf}
                arrive={stop.arrive === null ? null : clock(stop.arrive)}
                onOpen={() => setPicked(open === stop.key ? "none" : stop.key)}
                onUp={i ? () => move(i, -1) : undefined} onDown={i < route.length - 1 ? () => move(i, 1) : undefined}
                onBranch={(address) => setPlan((p) => ({ ...p, branches: { ...p.branches, [stop.key]: address } }))}
                onMark={(line, status) => mark(stop, line, status)} onDeliver={(o) => deliver(stop, o)}
                onDone={() => { finish(stop); setPlan((p) => ({ ...p, extras: p.extras.filter((x) => `extra:${x.id}` !== stop.key) })); }}
              />
            ))}
          </ol>
          {adding ? (
            <div className="mt-4 flex gap-2">
              <select autoFocus aria-label="Add a stop" defaultValue="" className="h-12 min-w-0 flex-1 rounded-lg border bg-background px-3 text-base" onChange={(e) => {
                const site = [...sites, ...STORES.flatMap((s) => s.branches.map((b) => ({ id: b.address, title: s.name, address: b.address, place: b })))].find((s) => s.id === e.target.value);
                if (site) setPlan((p) => ({ ...p, extras: [...p.extras.filter((x) => x.id !== site.id), { id: site.id, title: site.title, address: site.address, place: site.place && { lat: site.place.lat, lng: site.place.lng } }] }));
                setAdding(false);
              }}>
                <option value="">Where to?</option>
                <optgroup label="Jobs">{sites.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</optgroup>
                <optgroup label="Stores">{STORES.flatMap((s) => s.branches.map((b) => <option key={b.address} value={b.address}>{s.name}, {b.address.split(", ")[1]}</option>))}</optgroup>
              </select>
              <Button variant="ghost" className="h-12 w-12" aria-label="Never mind" onClick={() => setAdding(false)}><X className="h-5 w-5" /></Button>
            </div>
          ) : (
            <Button variant="ghost" className="mt-3 h-12 px-2 text-base text-primary" onClick={() => setAdding(true)}><Plus className="mr-1 h-5 w-5" />Add a stop</Button>
          )}
          {!!done.length && <Loaded stops={done.flatMap((s) => s.lines)} saving={saving} onUndo={(l) => run(l.id, () => onMark(l.id, null))} />}
        </section>
      </div>

      {!!waiting.length && (
        <section>
          <h2 className="border-b pb-2 text-lg font-semibold">Waiting for a PM&apos;s OK</h2>
          <ul className="divide-y">
            {waiting.map((o) => (
              <OrderRow key={o.id} order={o}>
                <Button className="h-12" disabled={saving} onClick={() => run(o.id, () => onApprove(o.id))}>{touched === o.id ? "Saving..." : "OK to buy"}</Button>
              </OrderRow>
            ))}
          </ul>
        </section>
      )}
      {!!later.length && (
        <section>
          <h2 className="border-b pb-2 text-lg font-semibold">Not today</h2>
          <ul className="divide-y">
            {later.map((o) => (
              <OrderRow key={o.id} order={o}>
                <Button variant="outline" className="h-12" onClick={() => setPlan((p) => ({ ...p, pulled: [...p.pulled, o.id] }))}>Bring it today</Button>
              </OrderRow>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function OrderRow({ order: o, children }: { order: RunOrder; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-4 py-4">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{o.toShop && "Pick up at "}{o.job}{o.urgent && <Urgent />}</p>
        <p className="text-sm text-muted-foreground">{o.lines.map((l) => `${amount(l)} ${l.name}`).join(", ")}</p>
        <p className="text-sm text-muted-foreground">{o.requestedBy}{o.neededBy && `, needed ${day(o.neededBy)}`}</p>
      </div>
      {children}
    </li>
  );
}

function StopRow({ stop, n, open, arrive, saving, touched, jobOf, onOpen, onUp, onDown, onBranch, onMark, onDeliver, onDone }: {
  stop: PlannedStop; n: number; open: boolean; arrive: string | null; saving: boolean; touched: string | null; jobOf: Map<string, string>;
  onOpen: () => void; onUp?: () => void; onDown?: () => void; onBranch: (address: string) => void;
  onMark: (line: RunLine, status: RunLineStatus) => void; onDeliver: (order: RunOrder) => void; onDone: () => void;
}) {
  const branches = stop.kind === "store" ? STORES.find((s) => s.name === stop.title)?.branches ?? [] : [];
  const left = stop.lines.filter((l) => !l.status).length;
  const drops = stop.kind === "job" || stop.kind === "back";
  const noStore = stop.kind === "store" && stop.key === "store:";
  const to = stop.kind === "store" ? `${stop.title}, ${stop.address ?? "North Shore MA"}` : stop.address;
  return (
    <li className="border-b">
      <button type="button" aria-expanded={open} onClick={onOpen} className="flex w-full items-center gap-4 py-4 text-left">
        <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center text-base font-bold tabular-nums text-white", drops ? "rounded-full bg-neutral-900 dark:bg-white dark:text-black" : "rounded-md bg-primary")}>{n}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-lg font-semibold leading-snug">{stop.kind === "take" && "Pick up at "}{stop.title}{stop.urgent && <Urgent />}</span>
          <span className="block text-sm text-muted-foreground">
            {[drops ? `Drop ${stop.orders.reduce((t, o) => t + o.lines.length, 0)}` : stop.kind === "extra" ? "Added stop" : `Pick up ${left}`,
              arrive && `about ${arrive}`, stop.drive ? `${stop.drive} min drive` : null].filter(Boolean).join(", ")}
          </span>
        </span>
        <ChevronDown className={cn("h-5 w-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {stop.tooEarly && <p className="-mt-2 pb-3 pl-[3.25rem] text-sm font-medium text-destructive">{stop.kind === "back" ? "You still have things to pick up for the shop first." : "You still need to pick up for this job first."}</p>}
      {open && (
        <div className="pb-5">
          {!noStore && <div className="flex gap-2">
            {to && stop.drive !== 0 && (
              <Button asChild size="lg" className="h-12 flex-1 text-base" variant={stop.kind === "shop" ? "outline" : "default"}>
                <a href={driveLink(to)} target="_blank" rel="noreferrer"><Navigation className="mr-2 h-5 w-5" />Drive there</a>
              </Button>
            )}
            <Button variant="outline" className="h-12 w-12" disabled={!onUp} aria-label={`Go to ${stop.title} sooner`} onClick={onUp}><ArrowUp className="h-5 w-5" /></Button>
            <Button variant="outline" className="h-12 w-12" disabled={!onDown} aria-label={`Go to ${stop.title} later`} onClick={onDown}><ArrowDown className="h-5 w-5" /></Button>
          </div>}
          {branches.length > 1
            ? <select aria-label={`Which ${stop.title}`} value={stop.address ?? ""} onChange={(e) => onBranch(e.target.value)} className="mt-2 h-11 w-full bg-background text-sm text-muted-foreground">{branches.map((b) => <option key={b.address}>{b.address}</option>)}</select>
            : stop.address && <p className="mt-2 text-sm text-muted-foreground">{stop.address}</p>}

          {!!stop.lines.length && (
            <ul className="mt-2 flex flex-col">
              {stop.lines.map((line) => (
                <li key={line.id} className="flex items-center gap-1 py-2">
                  <button type="button" disabled={saving} aria-pressed={line.status === "loaded"} onClick={() => onMark(line, line.status ? null : "loaded")} className="flex min-w-0 flex-1 items-center gap-4 text-left">
                    <Picture line={line} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold leading-snug"><span className="tabular-nums">{amount(line)}</span> {line.name}</span>
                      <span className="block text-sm text-muted-foreground">{[line.note, line.bin && `Bin ${line.bin}`, line.from ? `goes to ${jobOf.get(line.orderId)}` : `for ${jobOf.get(line.orderId)}`].filter(Boolean).join(", ")}</span>
                      <span className={cn("block text-sm font-medium", line.status === "short" ? "text-destructive" : line.status ? "text-emerald-700 dark:text-emerald-400" : "text-primary")}>
                        {touched === line.id ? "Saving..." : line.status === "short" ? "Could not get it" : line.status ? "On the truck" : "Tap when it's on the truck"}
                      </span>
                    </span>
                  </button>
                  {line.status
                    ? <Button variant="ghost" size="icon" className="h-12 w-12" disabled={saving} aria-label={`Undo ${line.name}`} onClick={() => onMark(line, null)}><Undo2 className="h-5 w-5" /></Button>
                    : <Button variant="ghost" size="icon" className="h-12 w-12 text-muted-foreground" disabled={saving} aria-label={`Could not get ${line.name}`} title="Could not get it" onClick={() => onMark(line, "short")}><PackageX className="h-5 w-5" /></Button>}
                </li>
              ))}
            </ul>
          )}

          {stop.orders.map((o) => {
            const waitingOn = o.lines.filter((l) => !l.status).length;
            return (
              <div key={o.id} className="mt-4">
                <p className="text-sm text-muted-foreground">{[`For ${o.requestedBy}`, o.dropOff && `${o.toShop ? "it was at" : "leave it at"}: ${o.dropOff}`, o.neededBy && `needed ${day(o.neededBy)}`].filter(Boolean).join(", ")}</p>
                <ul className="mt-2 grid grid-cols-4 gap-2">
                  {o.lines.map((l) => (
                    <li key={l.id} className="min-w-0"><Picture line={l} fill /><p className="mt-1 text-xs leading-snug">{amount(l)} {l.name}</p></li>
                  ))}
                </ul>
                <Button size="lg" className="mt-3 h-14 w-full text-base" disabled={saving || o.status !== "ready"} onClick={() => onDeliver(o)}>
                  {touched === o.id ? "Saving..." : waitingOn ? `${count(waitingOn, "thing")} still to pick up` : stop.kind === "back" ? "Dropped at the shop" : "Delivered"}
                </Button>
              </div>
            );
          })}
          {stop.kind === "extra" && <Button size="lg" variant="outline" className="mt-3 h-12 w-full text-base" onClick={onDone}>Done here</Button>}
        </div>
      )}
    </li>
  );
}

function Picture({ line, fill }: { line: RunLine; fill?: boolean }) {
  return (
    <span className="relative block shrink-0">
      <MaterialPicture kind={line.kind} src={line.imageUrl} name={line.name} className={cn(fill ? "aspect-square w-full" : "h-24 w-24", line.status === "short" && "opacity-40")} />
      {line.status === "loaded" && <Check className="absolute right-1 top-1 h-6 w-6 rounded-full bg-emerald-600 p-1 text-white" />}
      {line.status === "short" && <X className="absolute right-1 top-1 h-6 w-6 rounded-full bg-destructive p-1 text-white" />}
    </span>
  );
}

function Loaded({ stops: lines, saving, onUndo }: { stops: RunLine[]; saving: boolean; onUndo: (line: RunLine) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-4">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-12 w-full items-center gap-2 text-left font-medium text-emerald-700 dark:text-emerald-400">
        <Check className="h-5 w-5" /><span className="flex-1">{count(lines.length, "thing")} picked up</span><ChevronDown className={cn("h-5 w-5 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <ul className="divide-y">
          {lines.map((l) => (
            <li key={l.id} className="flex items-center gap-3 py-1">
              <span className={cn("min-w-0 flex-1 text-sm", l.status === "short" && "text-destructive")}>{amount(l)} {l.name}{l.status === "short" && ", could not get it"}</span>
              <Button variant="ghost" size="icon" className="h-11 w-11" disabled={saving} aria-label={`Undo ${l.name}`} onClick={() => onUndo(l)}><Undo2 className="h-5 w-5" /></Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Urgent() {
  return <span className="ml-2 whitespace-nowrap rounded bg-destructive px-1.5 py-0.5 align-middle text-xs font-semibold text-white">Urgent</span>;
}
