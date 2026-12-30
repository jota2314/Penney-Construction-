import { NextResponse } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/auth/get-user";
import { createClient } from "@/lib/supabase/server";
import { canUseTalkToOrder } from "@/lib/materials/access";
import { loadCatalog, loadJobs } from "@/lib/materials/load";
import { takeOrder } from "@/lib/materials/talk";
import type { TalkRequest } from "@/lib/materials/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const shape = z.object({
  mode: z.enum(["bring", "take"]).optional(),
  projectId: z.string().uuid().nullable(),
  said: z.string().max(4000),
  turns: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(4000) })).max(60),
  draft: z.object({
    items: z.array(z.record(z.string(), z.unknown())).max(60),
    neededBy: z.string().nullable(),
    urgent: z.boolean(),
    dropOff: z.string().nullable(),
  }),
  photo: z.object({
    mediaType: z.enum(["image/jpeg", "image/png", "image/webp"]),
    data: z.string().max(4_000_000),
    path: z.string().startsWith("material-orders/").nullable(),
  }).nullable(),
}).refine((r) => r.said.trim() || r.photo, "Nothing was said");

export async function POST(request: Request) {
  const user = await getUser();
  if (!user?.profile || !canUseTalkToOrder(user.realProfile?.email)) {
    return NextResponse.json({ error: "Sign in again to order." }, { status: 403 });
  }
  const parsed = shape.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "I didn't catch that. Try again." }, { status: 400 });
  try {
    const supabase = await createClient();
    const [{ catalog, thumbs }, jobs] = await Promise.all([loadCatalog(supabase), loadJobs(supabase)]);
    return NextResponse.json(await takeOrder({
      request: parsed.data as unknown as TalkRequest, catalog, thumbs, jobs, userId: user.id,
    }));
  } catch (error) {
    console.error("talk_to_order_failed", error instanceof Error ? error.name : "Unknown");
    return NextResponse.json({ error: "I lost you for a second. Your order is safe, say that again." }, { status: 503 });
  }
}
