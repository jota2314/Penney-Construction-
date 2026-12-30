"use server";

import { z } from "zod";
import { getUser } from "@/lib/auth/get-user";
import { createClient } from "@/lib/supabase/server";
import { canUseTalkToOrder } from "@/lib/materials/access";
import { approveOrder, deliverOrder, orderShape, refreshOrders, saveOrder, startTrip, type OrderActor } from "@/lib/materials/orders";
import type { OrderDraft, RunLineStatus } from "@/lib/materials/types";

async function viewer(): Promise<OrderActor | null> {
  const user = await getUser();
  if (!user?.profile || !canUseTalkToOrder(user.realProfile?.email)) return null;
  return {
    db: await createClient(),
    id: user.id,
    name: user.profile.full_name || user.profile.email,
    role: user.profile.role as string | null,
  };
}

export async function sendTalkOrder(input: {
  projectId: string; said: string; draft: OrderDraft;
}): Promise<{ number?: string; waitingOnPm?: boolean; alsoWithRick?: boolean; error?: string }> {
  const me = await viewer();
  if (!me) return { error: "Sign in again to send this order." };
  const parsed = orderShape.safeParse(input);
  if (!parsed.success) return { error: "Something on the order is missing. Check the job and the quantities." };
  const { number, waitingOnPm, alsoWithRick, error } = await saveOrder(me, parsed.data);
  return error ? { error } : { number, waitingOnPm, alsoWithRick };
}

export async function markRunLine(lineId: string, status: RunLineStatus): Promise<{ error?: string }> {
  const me = await viewer();
  if (!me) return { error: "Sign in again." };
  const { error } = await me.db.rpc("material_run_mark_line", {
    p_line_id: lineId, p_status: status, p_performed_by_name: me.name,
  });
  if (error) return { error: error.message };
  refreshOrders();
  return {};
}

export async function approveRunOrder(orderId: string): Promise<{ error?: string }> {
  const me = await viewer();
  if (!me) return { error: "Sign in again." };
  const { error } = await approveOrder(me, orderId);
  return error ? { error } : {};
}

export async function deliverRunOrder(orderId: string): Promise<{ error?: string }> {
  const me = await viewer();
  if (!me) return { error: "Sign in again." };
  return deliverOrder(me, orderId);
}

export async function startRun(stops: { orderId: string; minutes: number | null }[]): Promise<{ error?: string }> {
  const me = await viewer();
  if (!me) return { error: "Sign in again." };
  const parsed = z.array(z.object({ orderId: z.string().uuid(), minutes: z.number().min(0).max(1440).nullable() })).min(1).max(60).safeParse(stops);
  return parsed.success ? startTrip(me, parsed.data) : { error: "Nothing on the route to start." };
}
