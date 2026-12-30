import { NextResponse } from "next/server";
import { z } from "zod";
import { callTool } from "@/lib/robot/connector";
import { robotRequest } from "@/lib/robot/request";

const Body = z.object({ name: z.string().min(1).max(255), type: z.string().max(100) });

/** A place to put one file the person adds. The browser uploads it there itself, so size is not a problem here. */
export async function POST(request: Request) {
  const who = await robotRequest(request);
  if ("no" in who) return who.no;
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const r = await callTool(who.connector, "prepare_photo_upload", { filename: body.data.name, mime_type: body.data.type || "application/octet-stream" });
  let place: { storage_path?: string; upload_url?: string } = {};
  try { place = r.ok ? JSON.parse(r.text) : {}; } catch { /* handled below */ }
  if (!place.storage_path || !place.upload_url) return NextResponse.json({ error: r.error ?? "The file could not be added" }, { status: 502 });
  return NextResponse.json({ path: place.storage_path, url: place.upload_url });
}
