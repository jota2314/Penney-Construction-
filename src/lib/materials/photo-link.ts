import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The link that adds pictures to one material order, for somebody ordering from
 * Claude on a phone. It works without signing in, so it opens one order only,
 * can only add to it, and stops working after two days.
 */
export const PHOTO_LINK_HOURS = 48;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const hex = (uuid: string) => Buffer.from(uuid.replace(/-/g, ""), "hex");
const uuid = (b: Buffer) => b.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
const mac = (body: Buffer, secret: string) =>
  createHmac("sha256", secret).update("material-order-photos:v1:").update(body).digest().subarray(0, 24);

export function makePhotoToken(orderId: string, actorId: string, secret: string, now = Date.now()): string {
  if (!UUID.test(orderId) || !UUID.test(actorId) || !secret) throw new Error("A photo link needs an order, a person and a secret.");
  const until = Buffer.alloc(4);
  until.writeUInt32BE(Math.floor(now / 1000) + PHOTO_LINK_HOURS * 3600);
  const body = Buffer.concat([hex(orderId), hex(actorId), until]);
  return Buffer.concat([body, mac(body, secret)]).toString("base64url");
}

export function readPhotoToken(token: string, secret: string, now = Date.now()): { orderId: string; actorId: string } | null {
  if (!secret || !/^[\w-]{80}$/.test(token)) return null;
  const all = Buffer.from(token, "base64url");
  if (all.length !== 60) return null;
  const body = all.subarray(0, 36);
  if (!timingSafeEqual(all.subarray(36), mac(body, secret))) return null;
  if (body.readUInt32BE(32) * 1000 < now) return null;
  return { orderId: uuid(body.subarray(0, 16)), actorId: uuid(body.subarray(16, 32)) };
}
