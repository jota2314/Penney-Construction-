import "server-only";
import { sendLargeEmailWithAccessToken } from "@/lib/google/gmail";
import { getAccessTokenFromRefreshToken } from "@/lib/google/server-auth";
import type { createAdminClient } from "@/lib/supabase/admin";
import { bare, escapeHtml, phoneText } from "./send-as-words";

type Admin = ReturnType<typeof createAdminClient>;
const ORANGE = "#D97706", GREY = "#3d3d3d", SITE = "https://www.PenneyConstructionInc.com", APP = "https://www.penneyconstruction.build";
/** The same signatures the office email tool puts on (penney-mcp send-email.ts). */
const KNOWN: Record<string, { title: string; phone?: string; picture?: string }> = {
  "jbetancur@penneyconstructioninc.com": { title: "Estimating & Pre-Construction", phone: "617-596-2476", picture: `${APP}/jorge-avatar.png` },
  "rpenney@penneyconstructioninc.com": { title: "Owner", phone: "978-621-4387", picture: `${APP}/ryan-avatar.png` },
  "manderson@penneyconstructioninc.com": { title: "Project Manager" },
  "hclick@penneyconstructioninc.com": { title: "Project Manager" },
};

export function signatureOf(p: { name: string; email: string; phone?: string | null }): string {
  const k = KNOWN[p.email.toLowerCase()], phone = k?.phone ?? phoneText(p.phone), label = (l: string) => `<span style="color:${ORANGE};font-weight:bold">${l}</span>`;
  return `<br><table cellpadding="0" cellspacing="0" border="0" style="font-family:Arial,Helvetica,sans-serif"><tr>
<td style="padding-right:18px;vertical-align:middle"><img src="${k?.picture ?? `${APP}/logo-email.jpg`}" width="96" height="96" alt="${escapeHtml(p.name)}" style="display:block;border-radius:50%"></td>
<td style="vertical-align:middle"><div style="color:${ORANGE};font-weight:bold;font-size:18px;line-height:1.3">${escapeHtml(p.name)}</div>
<div style="color:${GREY};font-size:13.5px;margin-top:3px">${k ? `${escapeHtml(k.title)} at ` : ""}<a href="${SITE}" style="color:${ORANGE};text-decoration:none;font-weight:bold">Penney&nbsp;Construction,&nbsp;Inc.</a></div>
<div style="background-color:${ORANGE};height:3px;line-height:3px;font-size:3px;margin:10px 0;width:380px">&nbsp;</div>
<div style="color:${GREY};font-size:13px;line-height:1.7">${phone ? `${label("M")}&nbsp;${phone}&nbsp;&nbsp;&nbsp;` : ""}${label("E")}&nbsp;<a href="mailto:${escapeHtml(p.email)}" style="color:${GREY};text-decoration:none">${escapeHtml(p.email)}</a><br>${label("W")}&nbsp;<a href="${SITE}" style="color:${GREY};text-decoration:none">www.PenneyConstructionInc.com</a></div></td></tr></table>`;
}

export interface MailFile { filename: string; mimeType: string; content: string }
/** One email from this person's own mailbox, signed by them. Never from anybody else's: if theirs is not connected, it fails. */
export async function sendAs(admin: Admin, profileId: string | null, phone: string | null, to: { name: string; email: string }, items: { job: string; text: string }[], cc?: string, more: { subject?: string; files?: MailFile[]; threadId?: string } = {}): Promise<{ id: string; threadId: string }> {
  if (!profileId) throw new Error("no mailbox on file for whoever asked");
  const { data: me, error } = await admin.from("profiles").select("full_name, email, google_refresh_token").eq("id", profileId).maybeSingle();
  if (error) throw new Error(error.message);
  const token = me?.google_refresh_token ? await getAccessTokenFromRefreshToken(me.google_refresh_token as string) : null;
  if (!token || !me?.email) throw new Error("their Gmail is not connected to the app, they need to sign in again");
  const name = (me.full_name as string | null) ?? "Penney Construction", jobs = [...new Set(items.map((i) => i.job).filter(Boolean))];
  return sendLargeEmailWithAccessToken({
    to: to.email, ...(cc && cc !== (me.email as string).toLowerCase() ? { cc } : {}), ...(more.threadId ? { threadId: more.threadId } : {}), ...(more.files?.length ? { attachments: more.files } : {}), subject: more.subject || jobs.join(", ") || `Quick note from ${name.split(/\s+/)[0]}`, signature: signatureOf({ name, email: me.email as string, phone }),
    body: [`Hi ${escapeHtml(to.name.split(/[\s,]+/)[0])},`, ...items.map((i) => `${jobs.length > 1 && i.job ? `<b>${escapeHtml(i.job)}:</b> ` : ""}${escapeHtml(bare(i.text))}`), `Thanks,\n${escapeHtml(name.split(/\s+/)[0])}`].join("\n\n"),
  }, token);
}
