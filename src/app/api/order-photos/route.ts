import { NextRequest, NextResponse } from "next/server";
import { addPictures, finishShape, openPhotoLink, PhotoLinkError, storePicture } from "@/lib/materials/order-photos";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Pictures for one material order. The signed link is the permission, so there
 * is no sign-in. A form post saves one picture; a JSON post puts the saved
 * pictures on the order and tells Rick once.
 */
export async function POST(request: NextRequest) {
  const json = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
  if (request.headers.get("sec-fetch-site") === "cross-site") return json({ error: "Open the link again and post from that page." }, 403);
  if (Number(request.headers.get("content-length")) > 4_400_000) return json({ error: "That picture is too big." }, 413);
  try {
    const opened = await openPhotoLink(request.headers.get("x-photo-link") ?? "");
    if (request.headers.get("content-type")?.startsWith("multipart/form-data")) {
      const file = (await request.formData()).get("photo");
      if (!(file instanceof Blob)) return json({ error: "Pick a picture first." }, 400);
      return json({ path: await storePicture(opened, file) });
    }
    const input = finishShape.safeParse(await request.json().catch(() => null));
    if (!input.success) return json({ error: "Pick at least one picture." }, 400);
    return json(await addPictures(opened, input.data));
  } catch (error) {
    if (error instanceof PhotoLinkError) return json({ error: error.message }, error.status);
    console.error("order_photos_failed", error instanceof Error ? error.name : "Unknown");
    return json({ error: "That did not go through. Try again." }, 503);
  }
}
