import type { TrackedOrder } from "./types";

export const TRACK_STEPS = ["Sent", "OK to buy", "Getting it", "On the way", "Delivered"] as const;
/** The same five spots on the road for something coming back from a job. */
export const PICKUP_STEPS = ["Sent", "Rick has it", "Picking up", "On the way", "At the shop"] as const;

/** Where an order stands, in the words the person waiting for it would use. */
export function trackOrder(o: TrackedOrder, now: Date): { step: number; headline: string; detail: string; stopped: boolean } {
  const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
  const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric" });
  const today = day(now.toISOString());
  const got = o.lines.filter((l) => l.status === "loaded").length;
  const short = o.lines.filter((l) => l.status === "short").map((l) => l.name);
  const missing = short.length ? `Could not get: ${short.join(", ")}` : "";
  // A time from an earlier day says nothing about today.
  const eta = o.etaAt && day(o.etaAt) === today ? `about ${time(o.etaAt)}` : null;
  if (o.toShop) {
    if (o.status === "delivered") return {
      step: 4, headline: missing ? "At the shop, not all of it" : "At the shop", stopped: false,
      detail: [o.deliveredAt && `${day(o.deliveredAt) === today ? "Today" : day(o.deliveredAt)} at ${time(o.deliveredAt)}`, missing].filter(Boolean).join(". "),
    };
    if (o.status === "ready") return { step: 3, headline: "Picked up", detail: missing || "It's on the truck, on its way to the shop.", stopped: false };
    if (o.status === "approved") return {
      step: got || o.outAt ? 2 : 1, stopped: false,
      headline: got ? `${got} of ${o.lines.length} picked up` : o.outAt ? "Rick is on his way" : "Rick has it",
      detail: missing || (got || o.outAt ? "He'll bring it back to the shop." : "He has not gone for it yet."),
    };
  }
  switch (o.status) {
    case "rejected": return { step: 1, headline: "Not approved", detail: o.reason ?? "Ask your project manager.", stopped: true };
    case "cancelled": return { step: 0, headline: "Cancelled", detail: o.reason ?? "", stopped: true };
    case "pending": return { step: 1, headline: `Waiting for ${o.approver ?? "a project manager"}`, detail: "It has things to buy, so it needs an OK first.", stopped: false };
    case "delivered": return {
      step: 4, headline: missing ? "Delivered, not all of it" : "Delivered", stopped: false,
      detail: [o.deliveredAt && `${day(o.deliveredAt) === today ? "Today" : day(o.deliveredAt)} at ${time(o.deliveredAt)}`, o.dropOff && `left at: ${o.dropOff}`, missing].filter(Boolean).join(". "),
    };
    case "ready": if (o.outAt) return { step: 3, headline: eta ? `On the way, ${eta}` : "On the way", detail: missing || "Everything is on the truck.", stopped: false };
      return { step: 2, headline: "Loaded, waiting to go", detail: missing || "Everything is on the truck.", stopped: false };
    default: return {
      step: 2, headline: got ? `${got} of ${o.lines.length} on the truck` : "Rick has it", stopped: false,
      detail: [eta && `Should get to you ${eta}`, missing].filter(Boolean).join(". ") || (got ? "Rick is picking up the rest." : "He has not started loading it yet."),
    };
  }
}
