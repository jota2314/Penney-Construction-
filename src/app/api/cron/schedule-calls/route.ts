import { NextResponse } from "next/server";
import { pokeBoard } from "@/lib/calls/board";
import { lookAndCall } from "@/lib/calls/look";
import { pushCalls } from "@/lib/calls/orders";
import { callSubs } from "@/lib/calls/sub-calls";
import { sendSubMail } from "@/lib/calls/sub-mail";
import { answerTexts, textsOn } from "@/lib/calls/texts";
import { answerOurNumber, phoneMissing, readOurTexts } from "@/lib/calls/twilio";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/** Runs every hour to keep the phone line and the board right. Checking the jobs is not calling: most checks call nobody. */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!phoneMissing().length) {
    await answerOurNumber().then((s) => console.log("[calls] answering our number:", s), (e) => console.error("[calls] number check failed", e instanceof Error ? e.message : "unknown"));
  }
  const admin = createAdminClient();
  // Any text that came in and was not answered. Does nothing while texting is off.
  await (async () => {
    if (!(await textsOn(admin))) return;
    console.log("[texts] reading our number:", await readOurTexts(), await answerTexts(admin));
  })().catch((e) => console.error("[texts] check failed", e instanceof Error ? e.message.slice(0, 200) : "unknown"));
  // Anything a call left behind that never reached the board.
  await pokeBoard();
  // The quotes and answers we still need from subs. First, so a call that breaks can't stop it.
  const mail = await sendSubMail(admin).catch((e) => ({ skipped: e instanceof Error ? e.message.slice(0, 200) : "unknown", sent: [] as string[], closed: 0 }));
  console.log("[calls] sub mail", { skipped: mail.skipped ?? null, sent: mail.sent.length, closed: mail.closed });
  // And a call to whoever did not answer that email.
  const subs = await callSubs(admin).catch((e) => ({ skipped: e instanceof Error ? e.message.slice(0, 200) : "unknown", called: [] as string[] }));
  console.log("[calls] sub calls", { skipped: subs.skipped ?? null, called: subs.called.length });
  try {
    const r = await lookAndCall(admin);
    console.log("[calls] look", { skipped: r.skipped ?? null, called: r.called.length, texted: r.texted.length, noPhone: r.noPhone.length, failed: r.failed.length });
    const p = await pushCalls(admin).catch((e) => ({ skipped: e instanceof Error ? e.message.slice(0, 200) : "unknown", called: [] as string[] }));
    console.log("[calls] push", { skipped: p.skipped ?? null, called: p.called.length });
    return NextResponse.json({ ...r, pushed: p, mail, subs });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[cron] schedule calls failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
