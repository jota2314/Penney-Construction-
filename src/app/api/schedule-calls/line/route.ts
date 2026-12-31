import { upgradeWebSocket, waitUntil, type WebSocketData } from "@vercel/functions";
import { answerCall } from "@/lib/calls/answer";
import { signedByTwilio } from "@/lib/calls/twilio";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * The phone line. Twilio opens it when somebody picks up a call the scheduling
 * agent placed. Anything not signed by our Twilio account is hung up on, and
 * a call id works once.
 */
export async function GET(request: Request) {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Not here", { status: 404 });
  const ours = signedByTwilio(request.headers.get("x-twilio-signature"));
  return upgradeWebSocket((ws) => {
    if (!ours) return ws.close(1008);
    let call: Awaited<ReturnType<typeof answerCall>> = null, started = false, gone = false;
    const early = setTimeout(() => { if (!started) ws.close(1008); }, 8000);
    ws.on("error", () => ws.terminate());
    ws.on("close", () => { gone = true; clearTimeout(early); call?.line.close(); });
    ws.on("message", (data: WebSocketData) => {
      let m: Record<string, unknown>;
      try { m = JSON.parse(data.toString()); } catch { return; }
      if (m.type === "prompt") return m.last === false ? call?.line.talking(String(m.voicePrompt ?? "")) : call?.line.heard(String(m.voicePrompt ?? ""));
      if (m.type === "interrupt") return call?.line.interrupted(String(m.utteranceUntilInterrupt ?? ""));
      if (m.type === "error") return console.error("[calls] Twilio:", String(m.description ?? "").replace(/\d{4,}/g, "#").slice(0, 200));
      if (m.type !== "setup" || started) return;
      started = true;
      const id = String((m.customParameters as Record<string, unknown> | undefined)?.call ?? "");
      waitUntil((async () => {
        try {
          call = /^[0-9a-f-]{36}$/.test(id) ? await answerCall(createAdminClient(), ws, id, String(m.callSid ?? "")) : null;
          if (!call) return ws.close(1008);
          if (gone) call.line.close();
          await call.saved;
        } catch (e) {
          console.error("[calls] line broke", e instanceof Error ? e.message.slice(0, 200) : "unknown");
          ws.close(1011);
        }
      })());
    });
  }, { maxPayload: 65_536 });
}
