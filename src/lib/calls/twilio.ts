import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/** The company line the agent calls from. */
const FROM = "+19786985317";
export const LINE_PATH = "/api/schedule-calls/line";
const appUrl = () => (process.env.APP_BASE_URL ?? "https://www.penneyconstruction.build").replace(/\/$/, "");
const lineUrl = () => `${appUrl().replace(/^http/, "ws")}${LINE_PATH}`;
const inboundUrl = () => `${appUrl()}/api/schedule-calls/inbound`;
export const textUrl = () => `${appUrl()}/api/schedule-calls/text`;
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

/** The same check for a form Twilio posts: the address and every field in it. */
export function signedForm(signature: string | null, form: URLSearchParams, url = inboundUrl()): boolean {
  const k = keys();
  if (!k || !signature) return false;
  const fields = [...form.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([n, v]) => n + v).join("");
  return same(signature, createHmac("sha1", k.token).update(url + fields).digest("base64"));
}

const xml = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const sayXml = (words: string) => `<Response><Say>${xml(words)}</Say><Hangup/></Response>`;
/** boss: the people who run jobs. All English hears names better, and a longer pause lets them finish the sentence. */
export function callXml(callId: string, hints: string[], voice: string, boss = false): string {
  const attrs = Object.entries({
    url: lineUrl(), language: "en-US", ttsProvider: "ElevenLabs",
    // Version 4 with a low steadiness number: more life and up and down in the voice.
    voice: `${voice}-v4-0.35_0.8`, elevenlabsTextNormalization: "on",
    transcriptionLanguage: boss ? "en-US" : "multi", transcriptionProvider: "Deepgram", speechModel: "nova-3-general",
    speechTimeout: boss ? "900" : "600", partialPrompts: "true", interruptible: "speech", // The easiest there is: one short "hey" stops him (Jorge, 12/31). A plain "yeah" or "uh-huh" does not.
    interruptSensitivity: "high",
    ignoreBackchannel: "true", echoPromptFiltering: "true", reportInputDuringAgentSpeech: "none",
    hints: hints.map((h) => h.replace(/[^\p{L}\p{N} ]/gu, " ").trim()).filter(Boolean).slice(0, boss ? 90 : 20).join(","),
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
  const data = (await r.json().catch(() => ({}))) as { sid?: string; status?: string; code?: number; incoming_phone_numbers?: { sid: string; voice_url: string | null; voice_application_sid: string | null; trunk_sid: string | null; sms_url: string | null; sms_application_sid: string | null }[] };
  if (!r.ok) throw new Error(`Twilio said no (code ${Number(data.code) || r.status})`);
  return data;
}

export async function placeCall(to: string, callId: string, hints: string[], voice: string, boss = false): Promise<string> {
  const data = await api("Calls.json", new URLSearchParams({
    To: to, From: FROM, Twiml: callXml(callId, hints, voice, boss), Timeout: String(RING), TimeLimit: String(TALK_SECONDS), Record: "false",
  }));
  if (!data.sid) throw new Error("Twilio gave no call id");
  return data.sid;
}
export const callStatus = async (sid: string) => (await api(`Calls/${encodeURIComponent(sid)}.json`)).status ?? "";

/**
 * Point the company number at the agent, so he picks up when people call it.
 * Only when it points nowhere or at Twilio's demo: a setup somebody made stays.
 */
export async function answerOurNumber(): Promise<"on" | "turned on" | "used by something else"> {
  const list = await api(`IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(FROM)}`);
  const n = list.incoming_phone_numbers?.[0];
  if (!n) throw new Error("Our number is not on this Twilio account");
  if (n.voice_url === inboundUrl()) return "on";
  if (n.voice_application_sid || n.trunk_sid || (n.voice_url && !/^https:\/\/demo\.twilio\.com\//.test(n.voice_url))) return "used by something else";
  await api(`IncomingPhoneNumbers/${n.sid}.json`, new URLSearchParams({ VoiceUrl: inboundUrl(), VoiceMethod: "POST" }));
  return "turned on";
}

/** Twilio's code when the person texted STOP and it blocked us. */
export const OPTED_OUT = "code 21610";
/** Only texts.ts calls this, after it checked the switches and the person's yes. */
export async function placeText(to: string, body: string): Promise<string> {
  const data = await api("Messages.json", new URLSearchParams({ To: to, From: FROM, Body: body }));
  if (!data.sid) throw new Error("Twilio gave no text id");
  return data.sid;
}
/** Texts to the company number come to the agent. Like calls, a setup somebody made stays. */
export async function readOurTexts(): Promise<"on" | "turned on" | "used by something else"> {
  const n = (await api(`IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(FROM)}`)).incoming_phone_numbers?.[0];
  if (!n) throw new Error("Our number is not on this Twilio account");
  if (n.sms_url === textUrl()) return "on";
  if (n.sms_application_sid || (n.sms_url && !/^https:\/\/demo\.twilio\.com\//.test(n.sms_url))) return "used by something else";
  await api(`IncomingPhoneNumbers/${n.sid}.json`, new URLSearchParams({ SmsUrl: textUrl(), SmsMethod: "POST" }));
  return "turned on";
}
