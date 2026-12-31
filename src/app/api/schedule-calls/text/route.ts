import { after } from "next/server";
import { answerTexts, takeText, textsApproved } from "@/lib/calls/texts";
import { signedForm, textUrl, usPhone } from "@/lib/calls/twilio";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const empty = () => new Response("<Response/>", { headers: { "content-type": "text/xml" } });

/** Twilio posts every text to the company number here. Nothing happens until texting is approved. */
export async function POST(request: Request) {
  if (!textsApproved()) return new Response("Not here", { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > 20_000) return new Response("Too big", { status: 413 });
  const form = new URLSearchParams(await request.text());
  if (!signedForm(request.headers.get("x-twilio-signature"), form, textUrl())) return new Response("Not here", { status: 403 });
  const from = usPhone(form.get("From")), sid = form.get("MessageSid");
  if (!from || !sid) return empty();
  const admin = createAdminClient();
  try { await takeText(admin, from, sid, form.get("Body") ?? ""); } catch (e) {
    // An error here has Twilio show it as failed, so a lost text can be seen.
    console.error("[texts] could not keep a text", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return new Response("Try again", { status: 500 });
  }
  after(() => answerTexts(admin).catch((e) => console.error("[texts] answering failed", e instanceof Error ? e.message.slice(0, 200) : "unknown")));
  return empty();
}
