import type { Place } from "./stores";

/** Shared shapes for Talk to Order (crew and PMs) and Rick's Run (warehouse). */

export const MATERIAL_KINDS = [
  "sheet", "board", "lumber", "fastener", "bucket", "bag", "roll", "pipe", "wire",
  "tile", "tube", "paint", "door", "window", "tool", "hardware", "safety", "other",
] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];

export function toKind(value: string | null | undefined): MaterialKind {
  return (MATERIAL_KINDS as readonly string[]).includes(value ?? "")
    ? (value as MaterialKind)
    : "other";
}

export interface DraftItem {
  /** Stable across turns, so a card keeps its place and its photo. */
  key: string;
  itemId: string | null;
  name: string;
  detail: string;
  qty: number;
  unit: string;
  kind: MaterialKind;
  /** On the shelf right now for this catalog item. 0 for anything we buy. */
  inShop: number;
  /** Where the part we do not have gets bought. null = Rick picks. */
  store: string | null;
  note: string | null;
  /** The warehouse's own picture. */
  thumbUrl: string | null;
  /** field-captures path of the photo the crew took. */
  photoPath: string | null;
  /** Local preview of that photo. Never saved. */
  photoPreview?: string | null;
  /** Set when Rick picks this up at a job instead of the shop or a store. */
  pickup?: Pickup | null;
}

/** Something already on a job that Rick goes and gets. */
export interface Pickup {
  /** The job it is at. null = the job on the order. */
  from: string | null;
  /** The job it goes to. null = back to the Penney shop. */
  to: string | null;
}

/** Where a pickup really starts and ends. Taking it to the job it is already at means the shop. */
export function pickupEnds(pickup: Pickup, orderJob: string | null): Pickup {
  const from = pickup.from ?? orderJob;
  return { from, to: pickup.to === from ? null : pickup.to };
}

/** "bring" gets material to a job, "take" gets what is already on one. */
export type TalkMode = "bring" | "take";

export interface Suggestion {
  name: string;
  detail: string;
  qty: number;
  unit: string;
  kind: MaterialKind;
  why: string;
}

export interface OrderDraft {
  items: DraftItem[];
  neededBy: string | null;
  urgent: boolean;
  dropOff: string | null;
}

export interface TalkTurn {
  role: "user" | "assistant";
  text: string;
}

export interface TalkRequest {
  mode?: TalkMode;
  projectId: string | null;
  turns: TalkTurn[];
  said: string;
  draft: OrderDraft;
  photo: { mediaType: string; data: string; path: string | null } | null;
}

export interface TalkReply {
  say: string;
  readyToSend: boolean;
  draft: OrderDraft;
  suggestions: Suggestion[];
  /** Set when they named a different job out loud. */
  projectId: string | null;
}

export interface JobOption {
  id: string;
  name: string;
  project_number: string;
  /** Closed out lately. Nothing gets delivered there, but there may be something to go get. */
  finished?: boolean;
  /** Next few schedule steps, soonest first. */
  upcoming: { name: string; start: string }[];
}

export type RunLineStatus = "loaded" | "short" | null;

export interface JobPlace {
  id: string;
  name: string;
  address: string | null;
  place: Place | null;
}

export interface RunLine {
  id: string;
  orderId: string;
  name: string;
  note: string | null;
  qty: number;
  unit: string;
  kind: MaterialKind;
  source: "shop" | "store" | "job";
  /** The job it gets picked up at. */
  from: JobPlace | null;
  store: string | null;
  bin: string | null;
  imageUrl: string | null;
  status: RunLineStatus;
}

export interface RunOrder {
  id: string;
  number: string;
  projectId: string | null;
  job: string;
  address: string | null;
  place: Place | null;
  /** Everything on it comes back to the Penney shop. The job is where it is now. */
  toShop: boolean;
  requestedBy: string;
  neededBy: string | null;
  urgent: boolean;
  dropOff: string | null;
  said: string | null;
  status: "pending" | "approved" | "ready";
  outAt: string | null;
  lines: RunLine[];
}

/** One order as the person waiting for it sees it. */
export interface TrackedOrder {
  id: string;
  number: string;
  job: string;
  toShop: boolean;
  requestedBy: string;
  mine: boolean;
  /** Who has to OK it, by first name. */
  approver: string | null;
  canApprove: boolean;
  neededBy: string | null;
  urgent: boolean;
  dropOff: string | null;
  status: "pending" | "approved" | "ready" | "delivered" | "rejected" | "cancelled";
  createdAt: string;
  outAt: string | null;
  etaAt: string | null;
  deliveredAt: string | null;
  reason: string | null;
  lines: RunLine[];
}

/** How many of a line come off our shelf and how many get bought. */
export function splitLine(qty: number, inShop: number): { shop: number; buy: number } {
  const shop = Math.max(0, Math.min(qty, inShop));
  return { shop, buy: Math.max(0, qty - shop) };
}

/** Anything to buy waits for a PM, unless a PM or the office is the one asking. */
export function needsPmApproval(requesterRole: string | null | undefined, buysAnything: boolean): boolean {
  return buysAnything && (!requesterRole || requesterRole === "field");
}

export interface HelperItem {
  name: string;
  detail: string;
  /** Null until somebody who knows says how many. */
  qty: number | null;
  qtyFrom: string | null;
  unit: string;
  kind: MaterialKind;
  store: string | null;
  itemId: string | null;
  inShop: number;
}

export interface HelperNeed {
  key: string;
  projectId: string;
  job: string;
  step: string;
  stepDate: string | null;
  buyBy: string | null;
  why: string;
  items: HelperItem[];
}

export interface HelperReply { say: string; needs: HelperNeed[] }
