import { NextResponse } from "next/server";
import { lookAndCall } from "@/lib/calls/look";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/** Every hour of the work day: go over every job, decide who to call, and call them. */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const r = await lookAndCall(createAdminClient());
    console.log("[calls] hourly look", { skipped: r.skipped ?? null, called: r.called.length, noPhone: r.noPhone.length, failed: r.failed.length });
    return NextResponse.json(r);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[cron] schedule calls failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
