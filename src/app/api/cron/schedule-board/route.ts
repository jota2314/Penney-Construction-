import { after, NextResponse } from "next/server";
import { boardAfterCalls } from "@/lib/calls/board";
import { runOrders } from "@/lib/calls/orders";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/** Poked by the app itself when a call ends. Answers right away and does the work after. */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  after(async () => {
    try { console.log("[calls] orders", await runOrders(createAdminClient())); }
    catch (e) { console.error("[calls] orders failed", e instanceof Error ? e.message.slice(0, 300) : "unknown"); }
    try { console.log("[calls] board after calls", await boardAfterCalls(createAdminClient())); }
    catch (e) { console.error("[calls] board after calls failed", e instanceof Error ? e.message.slice(0, 300) : "unknown"); }
  });
  return NextResponse.json({ ok: true });
}
