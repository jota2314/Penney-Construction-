"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getUser } from "@/lib/auth/get-user";
import { createClient } from "@/lib/supabase/server";
import { canUseTalkToOrder, warehouseAlertUrl } from "@/lib/materials/access";
import { notifyMaterialOrder } from "@/lib/materials/notify";
import { needsPmApproval, splitLine, toKind, type OrderDraft, type RunLineStatus } from "@/lib/materials/types";

const draftShape = z.object({
  projectId: z.string().uuid(),
  said: z.string().max(6000),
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
    })).min(1).max(60),
  }),
});

async function viewer() {
  const user = await getUser();
  if (!user?.profile || !canUseTalkToOrder(user.realProfile?.email)) return null;
  return {
    supabase: await createClient(),
    authId: user.id,
    name: user.profile.full_name || user.profile.email,
    role: user.profile.role as string | null,
  };
}

export async function sendTalkOrder(input: {
  projectId: string; said: string; draft: OrderDraft;
}): Promise<{ number?: string; waitingOnPm?: boolean; error?: string }> {
  const me = await viewer();
  if (!me) return { error: "Sign in again to send this order." };
  const parsed = draftShape.safeParse(input);
  if (!parsed.success) return { error: "Something on the order is missing. Check the job and the quantities." };
  const { draft, projectId, said } = parsed.data;

  // Read the shelf again: it may have moved while they were talking.
  const ids = [...new Set(draft.items.map((i) => i.itemId).filter((v): v is string => !!v))];
  const { data: stock, error: stockError } = ids.length
    ? await me.supabase.from("warehouse_items").select("id, quantity_on_hand").in("id", ids)
    : { data: [], error: null };
  if (stockError) return { error: "The shop count could not be checked. Your order is still here, try again." };
  const left = new Map((stock ?? []).map((s) => [s.id as string, Math.max(0, Number(s.quantity_on_hand))]));

  const lines = draft.items.flatMap((i) => {
    const { shop, buy } = splitLine(i.qty, i.itemId ? left.get(i.itemId) ?? 0 : 0);
    if (i.itemId && shop) left.set(i.itemId, left.get(i.itemId)! - shop);
    const base = {
      item_name: i.detail ? `${i.name}, ${i.detail}` : i.name,
      unit: i.unit, notes: i.note, kind: toKind(i.kind),
      photo_path: i.photoPath?.startsWith("material-orders/") ? i.photoPath : null,
    };
    return [
      ...(shop > 0 ? [{ ...base, item_id: i.itemId, catalog_item_id: i.itemId, store_name: null, quantity: shop }] : []),
      ...(buy > 0 ? [{ ...base, item_id: null, catalog_item_id: i.itemId, store_name: i.store, quantity: buy }] : []),
    ];
  });

  const waitingOnPm = needsPmApproval(me.role, lines.some((l) => !l.item_id));
  const { data: order, error } = await me.supabase.from("material_orders").insert({
    project_id: projectId,
    needed_by: draft.neededBy,
    priority: draft.urgent ? "urgent" : "normal",
    delivery_method: "deliver_to_site",
    drop_off: draft.dropOff,
    spoken_text: said || null,
    requested_by: me.authId,
    requested_by_name: me.name,
    status: waitingOnPm ? "pending" : "approved",
    ...(waitingOnPm ? {} : { approved_by: me.authId, approved_at: new Date().toISOString() }),
  }).select("id, order_number, projects(name)").single();
  if (error || !order) return { error: "The order did not save. It is still here, try again." };

  const { error: linesError } = await me.supabase.from("material_order_items")
    .insert(lines.map((l) => ({ ...l, order_id: order.id })));
  if (linesError) {
    await me.supabase.from("material_orders").delete().eq("id", order.id);
    return { error: "The order did not save. It is still here, try again." };
  }

  const job = (order.projects as unknown as { name: string } | null)?.name ?? "a job";
  const count = `${draft.items.length} ${draft.items.length === 1 ? "item" : "items"}`;
  after(() => notifyMaterialOrder({
    to: waitingOnPm ? "pm" : "warehouse",
    source: "material_order",
    orderId: order.id,
    actorId: me.authId,
    title: `${draft.urgent ? "URGENT: " : ""}${job} needs ${count}`,
    body: `${me.name}${waitingOnPm ? " needs your OK to buy" : ""}: ${draft.items.map((i) => `${i.qty} ${i.name}`).join(", ")}`,
    url: waitingOnPm ? `/warehouse/orders/${order.id}` : warehouseAlertUrl(order.id),
  }));
  refresh();
  return { number: order.order_number, waitingOnPm };
}

export async function markRunLine(lineId: string, status: RunLineStatus): Promise<{ error?: string }> {
  const me = await viewer();
  if (!me) return { error: "Sign in again." };
  const { error } = await me.supabase.rpc("material_run_mark_line", {
    p_line_id: lineId, p_status: status, p_performed_by_name: me.name,
  });
  if (error) return { error: error.message };
  refresh();
  return {};
}

export async function approveRunOrder(orderId: string): Promise<{ error?: string }> {
  const me = await viewer();
  if (!me || !me.role || me.role === "field") return { error: "A project manager has to OK this one." };
  const { data, error } = await me.supabase.from("material_orders")
    .update({ status: "approved", approved_by: me.authId, approved_at: new Date().toISOString() })
    .eq("id", orderId).eq("status", "pending").select("id, order_number, projects(name)");
  if (error) return { error: error.message };
  if (data?.length) {
    const job = (data[0].projects as unknown as { name: string } | null)?.name ?? "a job";
    after(() => notifyMaterialOrder({
      to: "warehouse", source: "material_order", orderId, actorId: me.authId,
      title: `${job}: order ${data[0].order_number} is OK to buy`, body: `Approved by ${me.name}`, url: warehouseAlertUrl(orderId),
    }));
  }
  refresh();
  return {};
}

export async function deliverRunOrder(orderId: string): Promise<{ error?: string }> {
  const me = await viewer();
  if (!me) return { error: "Sign in again." };
  const { data, error } = await me.supabase.from("material_orders")
    .update({ status: "delivered" }).eq("id", orderId).eq("status", "ready")
    .select("order_number, projects(name), material_order_items(item_name, run_status)");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "Finish checking off this order first." };
  const short = data[0].material_order_items.filter((l) => l.run_status === "short").map((l) => l.item_name);
  const job = (data[0].projects as unknown as { name: string } | null)?.name ?? "the job";
  after(() => notifyMaterialOrder({
    to: "requester", source: "material_order_ready", orderId, actorId: me.authId,
    title: `Your material is at ${job}`,
    body: short.length ? `Could not get: ${short.join(", ")}` : `Everything on ${data[0].order_number} was delivered`,
    url: `/warehouse/orders/${orderId}`,
  }));
  refresh();
  return {};
}

function refresh() {
  for (const path of ["/warehouse", "/warehouse/run", "/warehouse/orders", "/crew/materials"]) revalidatePath(path);
}
