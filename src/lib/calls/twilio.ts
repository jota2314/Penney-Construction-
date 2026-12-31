import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/** The company line the agent calls from. */
const FROM = "+19786985317";
export const LINE_PATH = "/api/schedule-calls/line";
const lineUrl = () => `${(process.env.APP_BASE_URL ?? "https://www.penneyconstruction.build").replace(/\/$/, "").replace(/^http/, "ws")}${LINE_PATH}`;
const RING = 25;
/** Vercel closes a connection at 300 seconds, so Twilio ends the call a little before that. */
export const TALK_SECONDS = 285;

const keys = () => {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim(), token = process.env.TWILIO_AUTH_TOKEN?.trim();
  return sid && token ? { sid, token } : null;
};
/** What is missing, by name. Never a value. */
export function phoneMissing(): string[] {
  return ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"].filter((k) => !process.env[k]?.trim());
}

/** "(978) 555-0100 x12" and the like to +19785550100. Null when it is not one US number. */
export function usPhone(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/\s*(x|ext).*$/i, "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(digits) ? `+1${digits}` : null;
}

const same = (a: string, b: string) => {
  const [x, y] = [a, b].map((s) => createHmac("sha256", "compare").update(s).digest());
  return timingSafeEqual(x, y);
};
/** Only Twilio, holding the account's token, can sign our exact address. */
export function signedByTwilio(signature: string | null): boolean {
  const k = keys();
  if (!k || !signature) return false;
  const url = lineUrl();
  return [url, url.replace(/^ws/, "http")].some((u) => same(signature, createHmac("sha1", k.token).update(u).digest("base64")));
}

const xml = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function callXml(callId: string, hints: string[]): string {
  const attrs = Object.entries({
    url: lineUrl(), language: "en-US", ttsProvider: "ElevenLabs",
    // Version 4 with a low steadiness number: more life and up and down in the voice.
    voice: "UgBBYS2sOqTuMpoF3BR0-v4-0.35_0.8", elevenlabsTextNormalization: "on",
    transcriptionLanguage: "multi", transcriptionProvider: "Deepgram", speechModel: "nova-3-general",
    speechTimeout: "600", partialPrompts: "true", interruptible: "speech", interruptSensitivity: "medium",
    ignoreBackchannel: "true", echoPromptFiltering: "true", reportInputDuringAgentSpeech: "none",
    hints: hints.map((h) => h.replace(/[^\p{L}\p{N} ]/gu, " ").trim()).filter(Boolean).slice(0, 20).join(","),
  }).filter(([, v]) => v).map(([k, v]) => `${k}="${xml(v)}"`).join(" ");
  return `<Response><Connect><ConversationRelay ${attrs}><Parameter name="call" value="${xml(callId)}"/></ConversationRelay></Connect></Response>`;
}

async function api(path: string, body?: URLSearchParams) {
  const k = keys();
  if (!k) throw new Error(`Not set: ${phoneMissing().join(", ")}`);
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${k.sid}/${path}`, {
    method: body ? "POST" : "GET", body, signal: AbortSignal.timeout(10_000), cache: "no-store",
    headers: { authorization: `Basic ${Buffer.from(`${k.sid}:${k.token}`).toString("base64")}` },
  });
  const data = (await r.json().catch(() => ({}))) as { sid?: string; status?: string; code?: number };
  if (!r.ok) throw new Error(`Twilio said no (code ${Number(data.code) || r.status})`);
  return data;
}

export async function placeCall(to: string, callId: string, hints: string[]): Promise<string> {
  const data = await api("Calls.json", new URLSearchParams({
    To: to, From: FROM, Twiml: callXml(callId, hints), Timeout: String(RING), TimeLimit: String(TALK_SECONDS), Record: "false",
  }));
  if (!data.sid) throw new Error("Twilio gave no call id");
  return data.sid;
}
export const callStatus = async (sid: string) => (await api(`Calls/${encodeURIComponent(sid)}.json`)).status ?? "";
