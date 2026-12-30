import { SHOP, STORES, type Branch, type Place } from "./stores";
import type { RunLine, RunOrder } from "./types";

/**
 * Rick's route. The app works out the order itself: every pickup before the job
 * it is for, the shortest drive overall, urgent drops pulled forward. Times are
 * estimates from the distance; live traffic comes from the drive button.
 */
export interface ExtraStop { id: string; title: string; address: string; place: Place | null }

export interface Stop {
  key: string;
  /** take = pick up at a job. back = drop at our own shop. */
  kind: "shop" | "store" | "take" | "job" | "back" | "extra";
  title: string;
  address: string | null;
  place: Place | null;
  /** What gets loaded here (shop, store, take). */
  lines: RunLine[];
  /** What gets dropped here (job, back). */
  orders: RunOrder[];
  /** Keys of the pickups that have to come first. */
  after: string[];
  done: boolean;
  urgent: boolean;
}

export interface PlannedStop extends Stop {
  /** Minutes of driving from the stop before. Null when we cannot place it. */
  drive: number | null;
  /** Minutes after leaving. */
  arrive: number | null;
  /** This job sits before a pickup it needs. Only a hand-made order can do that. */
  tooEarly: boolean;
}

const WAIT = { shop: 15, store: 20, take: 10, job: 10, back: 10, extra: 10 } as const;
const MAX_EXACT = 11;

export function miles(a: Place, b: Place): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 7917.5 * Math.asin(Math.sqrt(h));
}

/** Roads run about a third longer than a straight line. Local roads, then Route 128 speed. */
export function driveMinutes(a: Place, b: Place): number {
  const road = miles(a, b) * 1.35;
  if (road < 0.1) return 0;
  return Math.max(2, Math.round(3 + Math.min(road, 5) * 2.4 + Math.max(0, road - 5) * 1.5));
}

/** Goes out today: urgent, already picked, no date, or needed by tomorrow. */
export function isForToday(order: RunOrder, tomorrow: string): boolean {
  return order.urgent || order.status === "ready" || !order.neededBy || order.neededBy <= tomorrow;
}

const pickupKey = (line: RunLine) => (line.from ? `take:${line.from.id}` : line.source === "shop" ? "shop" : `store:${line.store ?? ""}`);

export function buildStops(orders: RunOrder[], extras: ExtraStop[] = []): Stop[] {
  const stops = new Map<string, Stop>();
  const blank = { place: null, address: null, lines: [], orders: [], after: [], done: false, urgent: false };
  for (const order of orders) {
    for (const line of order.lines) {
      const key = pickupKey(line);
      if (!stops.has(key)) {
        stops.set(key, {
          ...blank, key, kind: key === "shop" ? "shop" : "store", lines: [],
          ...(line.from ? { kind: "take" as const } : {}),
          title: line.from ? line.from.name : key === "shop" ? "Penney shop" : line.store ?? "Pick a store",
          place: line.from ? line.from.place : key === "shop" ? SHOP : null,
          address: line.from ? line.from.address : key === "shop" ? SHOP.address : null,
        });
      }
      stops.get(key)!.lines.push(line);
    }
  }
  for (const order of orders) {
    const key = order.toShop ? "back" : `job:${order.projectId ?? order.id}`;
    if (order.toShop && !stops.has(key)) stops.set(key, { ...blank, key, kind: "back", title: "Back to the shop", address: SHOP.address, place: SHOP, orders: [], after: [] });
    if (!stops.has(key)) stops.set(key, { ...blank, key, kind: "job", title: order.job, address: order.address, place: order.place, orders: [], after: [] });
    const stop = stops.get(key)!;
    stop.orders.push(order);
    stop.urgent ||= order.urgent;
    stop.after = [...new Set([...stop.after, ...order.lines.filter((l) => !l.status).map(pickupKey)])];
  }
  for (const x of extras) stops.set(`extra:${x.id}`, { ...blank, key: `extra:${x.id}`, kind: "extra", title: x.title, address: x.address, place: x.place });
  for (const stop of stops.values()) {
    if (stop.kind === "shop" || stop.kind === "store" || stop.kind === "take") stop.done = stop.lines.every((l) => l.status);
    stop.lines.sort((a, b) => (a.bin ?? "~").localeCompare(b.bin ?? "~", undefined, { numeric: true }));
  }
  return [...stops.values()];
}

/** The branch that adds the least driving to the places already on the route. */
function pickBranch(stop: Stop, others: Place[], chosen?: string): Branch | null {
  const branches = STORES.find((s) => s.name === stop.title)?.branches ?? [];
  const picked = branches.find((b) => b.address === chosen);
  if (picked) return picked;
  const cost = (b: Branch) => {
    const near = others.map((p) => miles(b, p)).sort((x, y) => x - y);
    return (near[0] ?? 0) + (near[1] ?? near[0] ?? 0);
  };
  return [...branches].sort((a, b) => cost(a) - cost(b))[0] ?? null;
}

function bestOrder(stops: Stop[], from: Place): Stop[] {
  const n = stops.length;
  const index = new Map(stops.map((s, i) => [s.key, i]));
  const needs = stops.map((s) => s.after.reduce((mask, key) => (index.has(key) ? mask | (1 << index.get(key)!) : mask), 0));
  const leg = (a: Place, i: number) => driveMinutes(a, stops[i].place!) + WAIT[stops[i].kind];
  if (n > MAX_EXACT) {
    const order: Stop[] = [];
    let mask = 0;
    let at = from;
    while (order.length < n) {
      const free = stops.map((_, i) => i).filter((i) => !(mask & (1 << i)) && (needs[i] & mask) === needs[i]);
      const next = free.sort((a, b) => leg(at, a) - (stops[a].urgent ? 25 : 0) - leg(at, b) + (stops[b].urgent ? 25 : 0))[0];
      order.push(stops[next]);
      mask |= 1 << next;
      at = stops[next].place!;
    }
    return order;
  }
  // Shortest route over every allowed order. A minute counts more while an urgent drop is still waiting.
  const size = 1 << n;
  const cost = new Float64Array(size * n).fill(Infinity);
  const prev = new Int8Array(size * n).fill(-1);
  const weight = (mask: number) => 1 + 0.5 * stops.reduce((k, s, i) => k + (s.urgent && !(mask & (1 << i)) ? 1 : 0), 0);
  for (let i = 0; i < n; i++) if (!needs[i]) cost[(1 << i) * n + i] = leg(from, i) * weight(0);
  for (let mask = 1; mask < size; mask++) for (let last = 0; last < n; last++) {
    const so = cost[mask * n + last];
    if (so === Infinity) continue;
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i) || (needs[i] & mask) !== needs[i]) continue;
      const to = (mask | (1 << i)) * n + i;
      const c = so + leg(stops[last].place!, i) * weight(mask);
      if (c < cost[to]) { cost[to] = c; prev[to] = last; }
    }
  }
  let mask = size - 1;
  let last = 0;
  for (let i = 1; i < n; i++) if (cost[mask * n + i] < cost[mask * n + last]) last = i;
  const out: Stop[] = [];
  while (last >= 0) {
    out.unshift(stops[last]);
    const before = prev[mask * n + last];
    mask &= ~(1 << last);
    last = before;
  }
  return out;
}

export function planRoute(all: Stop[], options: { from?: Place; manual?: string[] | null; branches?: Record<string, string> } = {}): PlannedStop[] {
  const from = options.from ?? SHOP;
  const open = all.filter((s) => !s.done);
  const fixed = [from, ...open.flatMap((s) => (s.place ? [s.place] : []))];
  const placed = open.map((s) => {
    if (s.kind !== "store") return s;
    const branch = pickBranch(s, fixed, options.branches?.[s.key]);
    return branch ? { ...s, place: { lat: branch.lat, lng: branch.lng }, address: branch.address } : s;
  });
  const known = placed.filter((s) => s.place);
  const lost = placed.filter((s) => !s.place);
  // A store we cannot place still comes before the jobs that wait on it.
  const lostPickups = lost.filter((s) => s.kind === "store" || s.kind === "take");
  let order = [...lostPickups, ...(known.length ? bestOrder(known, from) : []), ...lost.filter((s) => !lostPickups.includes(s))];
  if (options.manual?.length) {
    const rank = new Map(options.manual.map((k, i) => [k, i]));
    const auto = new Map(order.map((s, i) => [s.key, i]));
    order = [...order].sort((a, b) => (rank.get(a.key) ?? 1000 + auto.get(a.key)!) - (rank.get(b.key) ?? 1000 + auto.get(b.key)!));
  }
  let at: Place = from;
  let clock = 0;
  let sure = true;
  const passed = new Set<string>();
  const openKeys = new Set(order.map((s) => s.key));
  return order.map((s) => {
    const drive = s.place ? driveMinutes(at, s.place) : null;
    // After a stop we cannot place, every later time would be a guess.
    if (drive === null) sure = false;
    clock += drive ?? 0;
    const planned: PlannedStop = {
      ...s, drive, arrive: sure ? clock : null,
      tooEarly: s.after.some((k) => openKeys.has(k) && !passed.has(k)),
    };
    clock += WAIT[s.kind];
    if (s.place) at = s.place;
    passed.add(s.key);
    return planned;
  });
}
