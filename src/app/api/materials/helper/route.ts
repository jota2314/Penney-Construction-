import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { canUseTalkToOrder } from "@/lib/materials/access";
import { askHelper } from "@/lib/materials/helper";
import { warehouseIntelligenceAccess } from "@/lib/warehouse/intelligence-server";

export const runtime = "nodejs";
export const maxDuration = 240;

const shape = z.object({
  question: z.string().trim().min(1).max(2000).nullable(),
  turns: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(4000) })).max(20),
});

/** Rick, the PMs and the office only: answers can quote prices off our receipts. */
export async function POST(request: Request) {
  const user = await warehouseIntelligenceAccess();
  if (!user || !canUseTalkToOrder(user.realProfile?.email)) return NextResponse.json({ error: "This is for the warehouse and the office." }, { status: 403 });
  const parsed = shape.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "I didn't catch that. Try again." }, { status: 400 });
  try {
    return NextResponse.json(await askHelper(await createClient(), { ...parsed.data, userId: user.id }));
  } catch (error) {
    console.error("warehouse_helper_failed", error instanceof Error ? error.name : "Unknown");
    return NextResponse.json({ error: "I could not get through the records. Try again in a minute." }, { status: 503 });
  }
}
