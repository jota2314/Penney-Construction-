import { NextResponse } from "next/server";
import { runDeliveryDay } from "@/lib/materials/delivery-day";
import { etHour, isCalendarDay, todayET } from "@/lib/sub-portal/et-day";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

/** Before the crew starts at 7. The cron fires at :30, so 6:30 AM. */
const HOUR_ET = 6;

/**
 * The 6:30 AM "deliveries today" alert. Vercel runs it hourly and it acts only
 * in the 6 AM hour in Massachusetts, so the clock changes never move it.
 * With the shared CRON_SECRET, ?dry=1 (and optionally &day=2027-01-05) returns
 * what each person would get and sends nothing.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const params = new URL(request.url).searchParams;
  const dry = params.get("dry") === "1";
  const now = new Date();
  const asked = params.get("day");
  const day = dry && isCalendarDay(asked) ? asked : todayET(now);
  if (!dry && etHour(now) !== HOUR_ET) return NextResponse.json({ skipped: "Runs at 6:30 AM ET", day });
  try {
    return NextResponse.json(await runDeliveryDay(createAdminClient(), { day, dry }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[cron] material delivery day failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
