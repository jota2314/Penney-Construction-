import { NextResponse } from "next/server";
import { pokeBoard } from "@/lib/calls/board";
import { lookAndCall } from "@/lib/calls/look";
import { answerOurNumber, phoneMissing } from "@/lib/calls/twilio";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/** Runs every hour to keep the phone line and the board right. It only goes over the jobs and calls people on its two rounds. */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!phoneMissing().length) {
    await answerOurNumber().then((s) => console.log("[calls] answering our number:", s), (e) => console.error("[calls] number check failed", e instanceof Error ? e.message : "unknown"));
  }
  // Anything a call left behind that never reached the board.
  await pokeBoard();
  try {
    const r = await lookAndCall(createAdminClient());
    console.log("[calls] look", { skipped: r.skipped ?? null, called: r.called.length, noPhone: r.noPhone.length, failed: r.failed.length });
    return NextResponse.json(r);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[cron] schedule calls failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
