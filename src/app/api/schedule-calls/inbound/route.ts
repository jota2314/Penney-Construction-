import { takeInbound } from "@/lib/calls/inbound";
import { sayXml, signedForm } from "@/lib/calls/twilio";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Twilio asks here what to do when somebody dials the company number. Only a request signed by our account gets an answer. */
export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") ?? 0) > 20_000) return new Response("Too big", { status: 413 });
  const form = new URLSearchParams(await request.text());
  if (!signedForm(request.headers.get("x-twilio-signature"), form)) return new Response("Not here", { status: 403 });
  let xml: string;
  try {
    xml = await takeInbound(createAdminClient(), form.get("From") ?? "", form.get("CallSid") ?? "", /^TN-Validation-Passed-[AB]/.test(form.get("StirVerstat") ?? ""));
  } catch (e) {
    console.error("[calls] could not take a call", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    xml = sayXml("Hi, this is the scheduling line at Penney Construction. Something went wrong on our end. Please try again in a few minutes.");
  }
  return new Response(xml, { headers: { "content-type": "text/xml" } });
}
