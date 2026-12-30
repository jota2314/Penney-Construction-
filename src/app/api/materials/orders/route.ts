import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadRun } from "@/lib/materials/load";
import { approveOrder, deliverOrder, orderShape, planOrder, saveOrder, type OrderActor } from "@/lib/materials/orders";
import { photoLink } from "@/lib/materials/order-photos";
import { mapsLink, STORES } from "@/lib/materials/stores";

export const runtime = "nodejs";

/**
 * POST /api/materials/orders: material orders for the Penney MCP only.
 * x-service-key + x-penney-actor (the verified caller's profile id), the same
 * handshake as /api/change-orders. The app itself uses the server actions.
 *
 * photo_link: a page where pictures get added to a sent order.
 * run: every open order, line by line. preview: how an order would split, nothing
 * saved. create, approve and deliver do exactly what the buttons in the app do.
 */
const inputs = z.discriminatedUnion("action", [
  z.object({ action: z.literal("run"), practice: z.boolean().optional() }).strict(),
  z.object({ action: z.literal("photo_link"), order_id: z.string().uuid() }).strict(),
  z.object({ action: z.literal("preview"), order: orderShape }).strict(),
  z.object({ action: z.literal("create"), order: orderShape }).strict(),
  z.object({ action: z.literal("approve"), order_id: z.string().uuid() }).strict(),
  z.object({ action: z.literal("deliver"), order_id: z.string().uuid() }).strict(),
]);

const refuse = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function caller(request: NextRequest): Promise<OrderActor | NextResponse> {
  const db = createAdminClient();
  const { data, error } = await db.from("app_settings").select("value").eq("key", "proposal_pdf_service_key").single();
  const expected = Buffer.from(String(data?.value ?? ""));
  const actual = Buffer.from(request.headers.get("x-service-key") ?? "");
  if (error || !expected.length || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return refuse("Unauthorized", 401);
  }
  const id = z.string().uuid().safeParse(request.headers.get("x-penney-actor"));
  if (!id.success) return refuse("Verified caller required", 401);
  const { data: profile } = await db.from("profiles").select("id, full_name, email, role").eq("id", id.data).maybeSingle();
  if (!profile) return refuse("Verified caller required", 401);
  if (!profile.role || profile.role === "field") return refuse("Ordering from chat is for the office. Use the crew app.", 403);
  return { db, id: profile.id, name: profile.full_name || profile.email, role: profile.role };
}

export async function POST(request: NextRequest) {
  const me = await caller(request);
  if (me instanceof NextResponse) return me;
  const parsed = inputs.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return refuse(parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "));
  }
  const input = parsed.data;

  if (input.action === "run") {
    const orders = await loadRun(me.db, input.practice ? me.id : null).catch(() => null);
    if (!orders) return refuse("Orders could not load.", 500);
    const stores = new Set(orders.flatMap((o) => o.lines.map((l) => l.store)).filter((s): s is string => !!s));
    return NextResponse.json({
      orders,
      directions: Object.fromEntries([...stores].map((s) => [s, mapsLink(s)])),
      stores: STORES.map(({ name, sells }) => ({ name, sells })),
    });
  }
  if (input.action === "photo_link") {
    const { data: order } = await me.db.from("material_orders").select("order_number, status, test_for, projects(name)").eq("id", input.order_id).maybeSingle();
    if (!order || (order.test_for && order.test_for !== me.id)) return refuse("No order with that id.", 404);
    if (!["pending", "approved"].includes(order.status)) return refuse("Rick has already finished that order. Send a new one.", 409);
    return NextResponse.json({
      order: order.order_number, job: (order.projects as unknown as { name: string } | null)?.name ?? null, url: photoLink(input.order_id, me.id),
    });
  }
  if (input.action === "approve") {
    const { changed, error } = await approveOrder(me, input.order_id);
    if (error) return refuse(error);
    return changed ? NextResponse.json({ approved: true }) : refuse("That order is not waiting for an OK.", 409);
  }
  if (input.action === "deliver") {
    const { error } = await deliverOrder(me, input.order_id);
    return error ? refuse(error, 409) : NextResponse.json({ delivered: true });
  }

  const pickupJobs = [...new Set(input.order.draft.items.flatMap((i) => [i.pickup?.from, i.pickup?.to]).filter((v): v is string => !!v))];
  if (pickupJobs.length) {
    const { data: found } = await me.db.from("projects").select("id").in("id", pickupJobs);
    if (found?.length !== pickupJobs.length) return refuse("One of the pickup jobs does not exist.", 404);
  }
  const { data: job } = await me.db.from("projects").select("name").eq("id", input.order.projectId).maybeSingle();
  if (!job) return refuse("No job with that id.", 404);
  const itemIds = [...new Set(input.order.draft.items.map((i) => i.itemId).filter((v): v is string => !!v))];
  if (itemIds.length) {
    const { data: found } = await me.db.from("warehouse_items").select("id").in("id", itemIds);
    if (found?.length !== itemIds.length) return refuse("One of those item ids is not in the shop list.", 404);
  }
  for (const path of new Set(input.order.draft.items.map((i) => i.photoPath).filter((v): v is string => !!v))) {
    const file = /^material-orders\/([\w.-]+)$/.exec(path)?.[1];
    const { data: found } = file
      ? await me.db.storage.from("field-captures").list("material-orders", { search: file, limit: 1 })
      : { data: null };
    if (!found?.some((f) => f.name === file)) return refuse("One of the pictures has not been uploaded yet.");
  }

  if (input.action === "create") {
    const { error, ...saved } = await saveOrder(me, input.order);
    return error ? refuse(error, 500) : NextResponse.json({ ...saved, job: job.name, photosUrl: saved.id ? photoLink(saved.id, me.id) : null });
  }
  const plan = await planOrder(me, input.order);
  if (!plan.orders) return refuse(plan.error, 500);
  return NextResponse.json({
    job: job.name,
    waitingOnPm: plan.orders.some((o) => o.waitingOnPm),
    lines: plan.orders.flatMap((o) => o.lines.map((l) => ({
      item: l.item_name, quantity: l.quantity, unit: l.unit,
      from: l.from_project_id ? "Picked up at a job" : l.item_id ? "Penney shop" : l.store_name ?? "Rick picks the store",
      ...(o.toShop ? { goes_to: "Penney shop" } : {}),
      picture: l.photo_path ? "photo" : l.kind, ...(l.notes ? { note: l.notes } : {}),
    }))),
    stores: STORES.map(({ name, sells }) => ({ name, sells })),
  });
}
