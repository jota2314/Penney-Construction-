import { NextResponse } from "next/server";
import sharp from "sharp";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUser } from "@/lib/auth/get-user";
import { z } from "zod";

const BUCKET = "daily-log-photos";
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic"];

export const maxDuration = 60;

/**
 * Upload path for camera photos the phone cannot shrink (very high-res
 * originals, ~20 MB on some Samsungs). Those are too big for a request to our
 * server (Vercel caps bodies at 4.5 MB), so:
 *   1. "sign": we hand back a one-time signed upload URL for the original;
 *      the phone sends it straight to storage.
 *   2. "attach": the server shrinks the original to the normal 1600px JPEG,
 *      stores it under the usual path, deletes the original and adds the
 *      photo to the log. If the server can't decode it either, the original
 *      itself is attached, so the photo is never lost.
 */
const Body = z.object({
  step: z.enum(["sign", "attach"]),
  logId: z.string().uuid(),
  uploadId: z.string().uuid(),
  contentType: z.string().optional(),
});

export async function POST(request: Request) {
  const user = await getUser();
  if (!user?.profile || !["owner", "precon_manager", "project_manager", "office_admin", "field"].includes(user.profile.role)) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { step, logId, uploadId } = parsed.data;

  const supabase = await createClient();
  const { data: log } = await supabase
    .from("daily_logs")
    .select("id, author_id, status")
    .eq("id", logId)
    .maybeSingle();
  if (!log) return NextResponse.json({ error: "Log not found" }, { status: 404 });
  if (log.status !== "completed" && log.author_id !== user.profile.id) {
    return NextResponse.json({ error: "Finish the shift before editing its daily log" }, { status: 403 });
  }

  const admin = createAdminClient();
  const bucket = admin.storage.from(BUCKET);
  const originalPath = `${logId}/${uploadId}-original`;
  const finalPath = `${logId}/${uploadId}.jpg`;

  if (step === "sign") {
    const contentType = ALLOWED_TYPES.includes(parsed.data.contentType ?? "") ? parsed.data.contentType! : "image/jpeg";
    const { data, error } = await bucket.createSignedUploadUrl(originalPath, { upsert: true });
    if (error || !data) return NextResponse.json({ error: error?.message || "Could not prepare upload" }, { status: 500 });
    return NextResponse.json({ path: data.path, token: data.token, contentType });
  }

  // attach
  let path = finalPath;
  const { data: blob, error: dlErr } = await bucket.download(originalPath);
  if (dlErr || !blob) {
    // A retry after a lost response: the shrunk copy may already be stored.
    const { data: existing } = await bucket.list(logId, { search: `${uploadId}.jpg`, limit: 10 });
    if (!existing?.some((o) => o.name === `${uploadId}.jpg`)) {
      return NextResponse.json({ error: dlErr?.message || "Original not found" }, { status: 404 });
    }
  } else {
    try {
      const small = await sharp(Buffer.from(await blob.arrayBuffer()), { limitInputPixels: false })
        .rotate()
        .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer();
      const { error: upErr } = await bucket.upload(finalPath, small, { contentType: "image/jpeg", upsert: true });
      if (upErr) throw upErr;
      await bucket.remove([originalPath]);
    } catch (err) {
      // Server couldn't shrink it either: keep the full-size original on the log.
      console.error("[daily-log-photo/direct] shrink failed, attaching original:", err);
      path = originalPath;
    }
  }

  const { data: appended, error: updErr } = await admin.rpc("append_daily_log_photo", {
    p_log_id: logId,
    p_path: path,
  });
  if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 });
  if (!appended) return NextResponse.json({ error: "Log not found" }, { status: 404 });
  return NextResponse.json({ ok: true, path });
}
