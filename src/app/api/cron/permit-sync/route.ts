import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runPermitSync } from "@/lib/permits/sync";

export const maxDuration = 60;

// Town portal notices (OpenGov, PermitLink) → permit status on each job.
// Runs 4 minutes after fetch-emails has stored the mail. `?days=240` replays
// history; each notice is recorded once, so a replay is safe.
export async function GET(request: Request) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const days = Number(new URL(request.url).searchParams.get("days")) || 14;
    const result = await runPermitSync(createAdminClient(), { days: Math.min(Math.max(days, 1), 400) });
    return NextResponse.json({ timestamp: new Date().toISOString(), ...result });
  } catch (err) {
    console.error("[cron] permit sync failed:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
