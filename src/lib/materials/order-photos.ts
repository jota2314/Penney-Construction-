import "server-only";
import { after } from "next/server";
import { z } from "zod";
import { keyUuid } from "@/lib/ids/key-uuid";
import { createAdminClient } from "@/lib/supabase/admin";
import { notifyMaterialOrder } from "./notify";
import { refreshOrders } from "./orders";
import { makePhotoToken, readPhotoToken } from "./photo-link";

const SITE = "https://www.penneyconstruction.build";
const secret = () => process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
export const MAX_PICTURES = 20;

export const photoLink = (orderId: string, actorId: string) => `${SITE}/order-photos/${makePhotoToken(orderId, actorId, secret())}`;

export class PhotoLinkError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

/** The order behind a link, or a reason somebody on a jobsite can act on. */
export async function openPhotoLink(token: string) {
  const link = readPhotoToken(token, secret());
  if (!link) throw new PhotoLinkError("This link has expired. Ask Claude for a new one.", 410);
  const db = createAdminClient();
  const [{ data: order, error }, { data: person }] = await Promise.all([
    db.from("material_orders")
      .select("id, order_number, status, project_id, to_shop, test_for, projects(name), material_order_items(id, item_name, photo_path, from_project_id, created_at)")
      .eq("id", link.orderId).maybeSingle(),
    db.from("profiles").select("id, full_name, email").eq("id", link.actorId).maybeSingle(),
  ]);
  if (error) throw new PhotoLinkError("The order did not load. Try again.", 503);
  if (!order || !person) throw new PhotoLinkError("That order is gone. Ask Claude to make a new one.", 404);
  const lines = [...order.material_order_items].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const froms = [...new Set(lines.map((l) => l.from_project_id as string | null))];
  return {
    db, order, lines, person,
    job: (order.projects as unknown as { name: string } | null)?.name ?? "a job",
    open: order.status === "pending" || order.status === "approved",
    /** Set when every line is picked up at the same job, so a new picture is too. */
    pickupFrom: lines.length && froms.length === 1 ? froms[0] : order.to_shop ? order.project_id as string | null : null,
  };
}
type Opened = Awaited<ReturnType<typeof openPhotoLink>>;

const CLOSED = "Rick has already finished this order. Ask Claude to send Rick a new one.";
const prefix = (orderId: string) => `material-orders/${orderId}_`;

export async function storePicture({ db, order, open }: Opened, file: Blob): Promise<string> {
  if (!open) throw new PhotoLinkError(CLOSED, 409);
  if (file.size > 4_000_000) throw new PhotoLinkError("That picture is too big.", 413);
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) throw new PhotoLinkError("That is not a picture Rick can open.");
  const path = `${prefix(order.id)}${crypto.randomUUID()}.jpg`;
  const { error } = await db.storage.from("field-captures").upload(path, bytes, { contentType: "image/jpeg" });
  if (error) throw new PhotoLinkError("That picture did not save. Try again.", 503);
  return path;
}

export const finishShape = z.object({
  /** Made once on the phone, so sending the same pictures twice adds them once. */
  batch: z.string().uuid(),
  pictures: z.array(z.object({
    path: z.string().max(200),
    lineId: z.string().uuid().nullable(),
    name: z.string().trim().max(160),
  })).min(1).max(MAX_PICTURES),
});

export async function addPictures(opened: Opened, input: z.infer<typeof finishShape>): Promise<{ added: number }> {
  const { db, order, open, lines, person, pickupFrom, job } = opened;
  if (!open) throw new PhotoLinkError(CLOSED, 409);
  const known = new Map(lines.map((l) => [l.id as string, l]));
  for (const p of input.pictures) {
    if (!p.path.startsWith(prefix(order.id))) throw new PhotoLinkError("One picture belongs to another order.");
    if (p.lineId && !known.has(p.lineId)) throw new PhotoLinkError("The order changed. Reload the page and try again.", 409);
    if (!p.lineId && !p.name && !pickupFrom) throw new PhotoLinkError("Say what each new item is, so Rick gets the right thing.");
  }
  const fresh = input.pictures.map((p, i) => ({ ...p, i })).filter((p) => !p.lineId);
  if (fresh.length) {
    const { error } = await db.from("material_order_items").upsert(fresh.map((p) => ({
      id: keyUuid(`material_order_picture:${order.id}:${input.batch}:${p.i}`), order_id: order.id,
      item_name: p.name || "What is in this picture", quantity: 1, unit: "each", kind: "other",
      photo_path: p.path, from_project_id: pickupFrom,
    })), { onConflict: "id", ignoreDuplicates: true });
    if (error) throw new PhotoLinkError("The pictures did not go on the order. Try again.", 503);
  }
  for (const p of input.pictures.filter((x) => x.lineId)) {
    const { error } = await db.from("material_order_items").update({ photo_path: p.path }).eq("id", p.lineId!).eq("order_id", order.id);
    if (error) throw new PhotoLinkError("The pictures did not go on the order. Try again.", 503);
  }
  const n = input.pictures.length;
  const names = input.pictures.map((p) => (p.lineId ? known.get(p.lineId)!.item_name : p.name || "see the picture"));
  after(() => notifyMaterialOrder({
    to: order.status === "pending" ? "pm" : "warehouse", source: "material_order", orderId: order.id, actorId: person.id,
    // Its own key: a second alert for the same order would otherwise be dropped as a repeat.
    noticeKey: keyUuid(`material_order_pictures:${order.id}:${input.batch}`),
    title: `${job}: ${n} new ${n === 1 ? "picture" : "pictures"} on ${order.order_number}`,
    body: `${person.full_name || person.email}: ${names.join(", ")}`,
    url: order.status === "pending" ? `/warehouse/orders/${order.id}` : "/warehouse/run",
  }));
  refreshOrders();
  return { added: n };
}
