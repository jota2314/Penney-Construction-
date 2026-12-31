import "server-only";
import { emailBodyToText } from "@/lib/email/body-text";
import { addDays, etDate, etStartOfDay, etTimeLabel } from "@/lib/sub-portal/et-day";
import type { createAdminClient } from "@/lib/supabase/admin";
import { newWords } from "./plan";

type Admin = ReturnType<typeof createAdminClient>;

const TEAM = "@penneyconstructioninc.com";
/** The app's own notices: they repeat the board, they are not news. */
const OWN_NOTICE = /^(re: |fwd?: )*(schedule (for|change)|approved for pay|payment confirmation)/i;
/** A rundown covers every job, so it gets room; everything else is a few lines. */
const RUNDOWN = /\beod\b|rundown|end of day|\bupdates?\b/i;
const RUNDOWN_MAX = 9000;
const EMAIL_MAX = 1300;
const TOTAL_MAX = 170_000;

interface EmailRow {
  id: string; subject: string | null; from_name: string | null; from_email: string | null; to_email: string | null;
  body: string | null; snippet: string | null; date: string; project_id: string | null; matched_project_id: string | null;
  rfc822_message_id: string | null;
}
export interface PlanEmails { byProject: Map<string, string[]>; other: string[] }

/**
 * The last three days of mail that can say who goes where: everything tied to
 * an active job, plus the team's and the subs' mail that is tied to none. One
 * sub's note often covers five jobs and never gets linked to any of them.
 */
export async function loadPlanEmails(admin: Admin, today: string, projectIds: string[]): Promise<PlanEmails> {
  const out: PlanEmails = { byProject: new Map(), other: [] };
  if (!projectIds.length) return out;
  const ids = projectIds.join(",");
  const { data, error } = await admin.from("inbox_emails")
    .select("id, subject, from_name, from_email, to_email, body, snippet, date, project_id, matched_project_id, rfc822_message_id")
    .gte("date", etStartOfDay(addDays(today, -3)).toISOString())
    .or(`project_id.in.(${ids}),matched_project_id.in.(${ids}),matched_subcontractor_id.not.is.null,from_email.ilike.*${TEAM}`)
    .order("date", { ascending: false }).limit(500);
  if (error) throw new Error(error.message);

  const active = new Set(projectIds);
  const seen = new Set<string>();
  let used = 0;
  // Newest first, so the oldest mail is what gets dropped when there is too much.
  for (const e of (data ?? []) as EmailRow[]) {
    const subject = e.subject?.trim() || "(no subject)";
    if (OWN_NOTICE.test(subject)) continue;
    // The same message sits in several mailboxes.
    const key = e.rfc822_message_id ?? `${e.from_email}|${subject}|${e.date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const team = !!e.from_email?.toLowerCase().endsWith(TEAM);
    const max = RUNDOWN.test(subject) ? RUNDOWN_MAX : EMAIL_MAX;
    const text = newWords(emailBodyToText(e.body) || e.snippet || "").slice(0, max);
    if (!text) continue;
    const line = `- ${etDate(e.date)} ${etTimeLabel(e.date)} ${e.from_name?.trim() || e.from_email || "Someone"}${team ? " (Penney)" : ""} to ${e.to_email ?? "?"} | ${subject}\n  ${text.replace(/\s*\n\s*/g, "\n  ")}`;
    if (used + line.length > TOTAL_MAX) break;
    used += line.length;
    const job = [e.project_id, e.matched_project_id].find((id) => id && active.has(id));
    if (job) out.byProject.set(job, [line, ...(out.byProject.get(job) ?? [])]);
    else out.other.unshift(line);
  }
  return out;
}
