import { NextResponse } from "next/server";
import { isCalendarDay, todayET } from "@/lib/sub-portal/et-day";
import { createAdminClient } from "@/lib/supabase/admin";
import { previewTomorrow, runTomorrowSchedule } from "@/lib/tomorrow/run";

export const maxDuration = 300;

/**
 * Tomorrow's schedule, every evening after the EODs. 6:15 PM: reads the
 * reports, the emails and the board, decides every job and puts it on the Job
 * Board, approved. 7:30: goes over it again with what came in since. 8:00:
 * emails the office. Nobody has to answer anything. Vercel calls it
 * every 15 minutes and the Massachusetts clock decides, so the time changes
 * never move it. With the shared CRON_SECRET, ?dry=1 (and optionally
 * &day=2026-12-28 for "today") returns the plan and sends and saves nothing.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const params = new URL(request.url).searchParams;
  const asked = params.get("day");
  try {
    const admin = createAdminClient();
    if (params.get("dry") === "1") {
      return NextResponse.json(await previewTomorrow(admin, isCalendarDay(asked) ? asked : todayET()));
    }
    return NextResponse.json(await runTomorrowSchedule(admin, new Date()));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[cron] tomorrow schedule failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
