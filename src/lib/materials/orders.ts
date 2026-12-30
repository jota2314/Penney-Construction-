import "server-only";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { notifyMaterialOrder } from "./notify";
import { needsPmApproval, pickupEnds, splitLine, toKind } from "./types";

/**
 * Saving, approving and delivering a material order. One code path for Talk to
 * Order in the app and for the Penney MCP, so both split the shop from the
 * stores, wait for a PM and tell Rick in the same way.
 */
export interface OrderActor {
  db: SupabaseClient;
  id: string;
  name: string;
  role: string | null;
}

export const orderShape = z.object({
  projectId: z.string().uuid(),
  said: z.string().max(6000),
  /** Only the person sending it sees it, and Rick's alerts come to them. */
  practice: z.boolean().optional(),
  draft: z.object({
    neededBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    urgent: z.boolean(),
    dropOff: z.string().max(300).nullable(),
    items: z.array(z.object({
      itemId: z.string().uuid().nullable(),
      name: z.string().trim().min(1).max(160),
      detail: z.string().trim().max(160),
      qty: z.number().positive().max(10000),
      unit: z.string().trim().min(1).max(20),
      kind: z.string(),
      store: z.string().max(80).nullable(),
      note: z.string().max(300).nullable(),
      photoPath: z.string().max(300).nullable(),
      pickup: z.object({ from: z.string().uuid().nullable(), to: z.string().uuid().nullable() }).nullish(),
    })).min(1).max(60),
  }),
});
export type OrderInput = z.infer<typeof orderShape>;

interface OrderLine {
  item_name: string; unit: string; notes: string | null; kind: string; photo_path: string | null; quantity: number;
  item_id: string | null; catalog_item_id: string | null; store_name: string | null; from_project_id: string | null;
}

/**
 * Split every item into what comes off the shelf now, what gets bought and what
 * Rick picks up at a job. An order goes to one place, so things going to
 * different places come back as separate orders.
 */
export async function planOrder(me: OrderActor, input: OrderInput) {
  const { draft } = input;
  // Read the shelf again: it may have moved while they were talking.
  const ids = [...new Set(draft.items.filter((i) => !i.pickup).map((i) => i.itemId).filter((v): v is string => !!v))];
  const { data: stock, error } = ids.length
    ? await me.db.from("warehouse_items").select("id, quantity_on_hand").in("id", ids)
    : { data: [], error: null };
  if (error) return { error: "The shop count could not be checked. Nothing was sent, try again." };
  const left = new Map((stock ?? []).map((s) => [s.id as string, Math.max(0, Number(s.quantity_on_hand))]));

  const trips = new Map<string, { projectId: string; toShop: boolean; lines: OrderLine[] }>();
  const add = (projectId: string, toShop: boolean, lines: OrderLine[]) => {
    const key = `${toShop ? "shop" : "job"}:${projectId}`;
    if (!trips.has(key)) trips.set(key, { projectId, toShop, lines: [] });
    trips.get(key)!.lines.push(...lines);
  };
  for (const i of draft.items) {
    const { shop, buy } = splitLine(i.qty, i.itemId ? left.get(i.itemId) ?? 0 : 0);
    const { from, to } = i.pickup ? pickupEnds(i.pickup, input.projectId) : { from: null, to: null };
    if (!from && i.itemId && shop) left.set(i.itemId, left.get(i.itemId)! - shop);
    const base = {
      item_name: i.detail ? `${i.name}, ${i.detail}` : i.name,
      unit: i.unit, notes: i.note, kind: toKind(i.kind),
      photo_path: i.photoPath?.startsWith("material-orders/") ? i.photoPath : null,
      from_project_id: from,
    };
    if (from) {
      add(to ?? from, !to, [{ ...base, item_id: null, catalog_item_id: i.itemId, store_name: null, quantity: i.qty }]);
      continue;
    }
    add(input.projectId, false, [
      ...(shop > 0 ? [{ ...base, item_id: i.itemId, catalog_item_id: i.itemId, store_name: null, quantity: shop }] : []),
      ...(buy > 0 ? [{ ...base, item_id: null, catalog_item_id: i.itemId, store_name: i.store, quantity: buy }] : []),
    ]);
  }
  return {
    orders: [...trips.values()].map((t) => ({
      ...t, waitingOnPm: needsPmApproval(me.role, t.lines.some((l) => !l.item_id && !l.from_project_id)),
    })),
  };
}

export async function saveOrder(
  me: OrderActor, input: OrderInput,
): Promise<{ id?: string; number?: string; waitingOnPm?: boolean; alsoWithRick?: boolean; error?: string }> {
  const plan = await planOrder(me, input);
  if (!plan.orders) return { error: plan.error };
  const { draft, said } = input;
  const failed = { error: "The order did not save. It is still here, try again." };

  const saved: { id: string; number: string; job: string; trip: (typeof plan.orders)[number] }[] = [];
  const undo = async () => { if (saved.length) await me.db.from("material_orders").delete().in("id", saved.map((o) => o.id)); };
  for (const trip of plan.orders) {
    const { data: order, error } = await me.db.from("material_orders").insert({
      project_id: trip.projectId,
      to_shop: trip.toShop,
      ...(input.practice ? { test_for: me.id } : {}),
      needed_by: draft.neededBy,
      priority: draft.urgent ? "urgent" : "normal",
      delivery_method: "deliver_to_site",
      drop_off: draft.dropOff,
      spoken_text: said || null,
      requested_by: me.id,
      requested_by_name: me.name,
      status: trip.waitingOnPm ? "pending" : "approved",
      ...(trip.waitingOnPm ? {} : { approved_by: me.id, approved_at: new Date().toISOString() }),
    }).select("id, order_number, projects(name)").single();
    if (error || !order) { await undo(); return failed; }
    saved.push({ id: order.id, number: order.order_number, job: jobName(order.projects) ?? "a job", trip });
    const { error: linesError } = await me.db.from("material_order_items")
      .insert(trip.lines.map((l) => ({ ...l, order_id: order.id })));
    if (linesError) { await undo(); return failed; }
  }

  for (const { id, job, trip } of saved) {
    const count = `${trip.lines.length} ${trip.lines.length === 1 ? "item" : "items"}`;
    after(() => notifyMaterialOrder({
      to: trip.waitingOnPm ? "pm" : "warehouse",
      source: "material_order",
      orderId: id,
      actorId: me.id,
      title: `${draft.urgent ? "URGENT: " : ""}${trip.toShop ? `Pick up ${count} at ${job}` : `${job} needs ${count}`}`,
      body: `${me.name}${trip.waitingOnPm ? " needs your OK to buy" : ""}: ${trip.lines.map((l) => `${l.quantity} ${l.item_name}`).join(", ")}${trip.toShop ? ". Bring it back to the shop." : ""}`,
      url: trip.waitingOnPm ? `/warehouse/orders/${id}` : "/warehouse/run",
    }));
  }
  refreshOrders();
  const waiting = saved.filter((o) => o.trip.waitingOnPm);
  return {
    id: saved[0].id, number: saved.map((o) => o.number).join(" and "),
    waitingOnPm: waiting.length > 0, alsoWithRick: waiting.length > 0 && waiting.length < saved.length,
  };
}

/** `changed` is false when somebody already approved it. */
export async function approveOrder(me: OrderActor, orderId: string): Promise<{ changed?: boolean; error?: string }> {
  if (!me.role || me.role === "field") return { error: "A project manager has to OK this one." };
  const { data, error } = await me.db.from("material_orders")
    .update({ status: "approved", approved_by: me.id, approved_at: new Date().toISOString() })
    .eq("id", orderId).eq("status", "pending").select("id, order_number, projects(name)");
  if (error) return { error: error.message };
  if (data?.length) {
    after(() => notifyMaterialOrder({
      to: "warehouse", source: "material_order", orderId, actorId: me.id,
      title: `${jobName(data[0].projects) ?? "a job"}: order ${data[0].order_number} is OK to buy`,
      body: `Approved by ${me.name}`, url: "/warehouse/run",
    }));
  }
  refreshOrders();
  return { changed: !!data?.length };
}

export async function deliverOrder(me: OrderActor, orderId: string): Promise<{ error?: string }> {
  const { data, error } = await me.db.from("material_orders")
    .update({ status: "delivered", delivered_at: new Date().toISOString() }).eq("id", orderId).eq("status", "ready")
    .select("order_number, to_shop, projects(name), material_order_items(item_name, run_status)");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "Finish checking off this order first." };
  const { to_shop: toShop, order_number: number } = data[0];
  const job = jobName(data[0].projects) ?? "the job";
  const short = data[0].material_order_items.filter((l) => l.run_status === "short").map((l) => l.item_name);
  after(() => notifyMaterialOrder({
    to: "requester", source: "material_order_ready", orderId, actorId: me.id,
    title: toShop ? `Picked up at ${job}, now at the shop` : `Your material is at ${job}`,
    body: short.length ? `Could not get: ${short.join(", ")}` : toShop ? `Everything on ${number} is back` : `Everything on ${number} was delivered`,
    url: "/warehouse/order?see=orders",
  }));
  refreshOrders();
  return {};
}

/**
 * Rick pulled out. Saves when each job should see him and tells whoever ordered,
 * once per order. Starting again later only moves the times.
 */
export async function startTrip(
  me: OrderActor, stops: { orderId: string; minutes: number | null }[],
): Promise<{ error?: string }> {
  if (!me.role || me.role === "field") return { error: "Only the warehouse can start a run." };
  const now = Date.now();
  const results = await Promise.all(stops.map(async ({ orderId, minutes }) => {
    const eta = minutes === null ? null : new Date(now + minutes * 60_000).toISOString();
    const fresh = await me.db.from("material_orders").update({ out_at: new Date(now).toISOString(), eta_at: eta })
      .eq("id", orderId).in("status", ["approved", "ready"]).is("out_at", null).select("order_number, projects(name)");
    if (fresh.error) return fresh.error.message;
    if (!fresh.data?.length) {
      const again = await me.db.from("material_orders").update({ eta_at: eta })
        .eq("id", orderId).in("status", ["approved", "ready"]).select("id");
      return again.error?.message;
    }
    const at = eta && new Date(eta).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
    after(() => notifyMaterialOrder({
      to: "requester", source: "material_order_out", orderId, actorId: me.id,
      title: `Rick is out on your order${at ? `, about ${at}` : ""}`,
      body: `${jobName(fresh.data[0].projects) ?? "Your job"}, order ${fresh.data[0].order_number}`,
      url: "/warehouse/order?see=orders",
    }));
    return undefined;
  }));
  refreshOrders();
  const failed = results.find(Boolean);
  return failed ? { error: failed } : {};
}

function jobName(project: unknown): string | null {
  return (project as { name: string } | null)?.name ?? null;
}

export function refreshOrders() {
  for (const path of ["/warehouse", "/warehouse/run", "/warehouse/order", "/warehouse/orders", "/crew/materials"]) revalidatePath(path);
}
