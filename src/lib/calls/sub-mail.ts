import "server-only";
import { JORGE_EMAILS } from "@/lib/auth/role-access";
import { isNotificationTestMode } from "@/lib/notifications/test-mode";
import { addDays, etParts, todayET } from "@/lib/sub-portal/et-day";
import { shortJobName } from "@/lib/subs/sub-digest";
import type { createAdminClient } from "@/lib/supabase/admin";
import { workDateAfter } from "@/lib/tomorrow/run";
import { normalizeTradeKey } from "@/lib/trade-key";
import { callMode } from "./look";
import { sendAs, type MailFile } from "./send-as";
import { chaseMail, firstMail, safeWords, subjectOf } from "./sub-mail-words";

type Admin = ReturnType<typeof createAdminClient>;
/** A stop in case something goes wrong, not the plan. */
const A_DAY = 10, A_SUB = 2, TIMES = 3, MOST_BYTES = 15 * 1024 * 1024, RYAN = "rpenney@penneyconstructioninc.com";
export const LIVE = ["lead", "estimating", "proposal_sent", "contracted", "in_progress"];
const WAITING = ["just_sent", "awaiting_reply", "received", "in_progress"];
/** Drawings only, and never one that sounds like our money. */
const MONEY_FILE = /price|pricing|estimate|proposal|quote|budget|invoice|contract|cost/i;
interface Row {
  id: string; project_id: string; kind: "get_quote" | "ask_sub"; trade: string | null; words: string | null; file_ids: string[] | null; quote_id: string | null; thread_id: string | null; tries: number; sent_at: string | null; first_sent_at: string | null; subcontractor_id: string;
  projects: { name: string; status: string; assigned_pm: string | null } | null; subcontractors: { company_name: string | null; contact_name: string | null; email: string | null; is_active: boolean | null } | null;
}
/** This trade needs no more asking on that job: the price is in from him, or somebody has the work. */
export async function tradeSettled(admin: Admin, r: Pick<Row, "project_id" | "trade" | "subcontractor_id">): Promise<{ price: string | null } | null> {
  const { data, error } = await admin.from("quote_requests").select("id,subcontractor_id,trade,amount,status").eq("project_id", r.project_id);
  if (error) throw new Error(error.message);
  const same = (data ?? []).filter((q) => normalizeTradeKey(q.trade) === normalizeTradeKey(r.trade));
  const price = same.find((q) => q.subcontractor_id === r.subcontractor_id && Number(q.amount) > 0 && WAITING.includes(q.status));
  return price || same.some((q) => ["accepted", "approved"].includes(q.status)) ? { price: (price?.id as string | undefined) ?? null } : null;
}
const why = (e: unknown) => (e instanceof Error ? e.message.slice(0, 200) : "unknown");

/**
 * Jorge, 12/31: "I sent an email to him, both together, the project manager and John, asking for a quote for this project."
 * Goes from Jorge's own mail with the job's project manager and Ryan on copy, work days in work hours, and keeps after it
 * until the answer is in. It never agrees to anything. On only while app_settings max_sub_emails = on.
 */
export async function sendSubMail(admin: Admin): Promise<{ skipped?: string; sent: string[]; closed: number }> {
  const none = (skipped: string) => ({ skipped, sent: [] as string[], closed: 0 }), at = new Date(), { hour } = etParts(at), today = todayET(at);
  if (hour < 8 || hour > 16 || workDateAfter(addDays(today, -1)) !== today) return none("not work hours");
  const { data: set, error } = await admin.from("app_settings").select("value").eq("key", "max_sub_emails").maybeSingle();
  if (error) throw new Error(error.message);
  if (set?.value?.trim().toLowerCase() !== "on" || (await callMode(admin)) === "off") return none("off");
  if (process.env.NODE_ENV !== "production" || (await isNotificationTestMode(admin))) return none("not here");
  const { data, error: e } = await admin.from("max_pushes").select("*, projects(name,status,assigned_pm), subcontractors(company_name,contact_name,email,is_active)")
    .in("kind", ["get_quote", "ask_sub"]).eq("status", "open").lte("next_on", today).order("created_at").limit(60);
  if (e) throw new Error(e.message);
  const rows = (data ?? []) as unknown as Row[], out = { sent: [] as string[], closed: 0 };
  if (!rows.length) return none("nothing to ask for");
  const [went, people] = await Promise.all([
    admin.from("max_pushes").select("subcontractor_id,sent_at").in("kind", ["get_quote", "ask_sub"]).gte("sent_at", new Date(at.getTime() - 30 * 3_600_000).toISOString()),
    admin.from("profiles").select("id,email,full_name,google_refresh_token"),
  ]);
  if (went.error ?? people.error) throw new Error((went.error ?? people.error)!.message);
  const jorge = (people.data ?? []).find((p) => p.email && JORGE_EMAILS.includes(p.email.toLowerCase()) && p.google_refresh_token);
  if (!jorge) return none("Jorge's Gmail is not connected");
  const perSub = new Map<string, number>();
  let total = 0;
  for (const w of went.data ?? []) if (todayET(new Date(w.sent_at as string)) === today) { total++; perSub.set(w.subcontractor_id as string, (perSub.get(w.subcontractor_id as string) ?? 0) + 1); }
  const save = async (r: Row, fields: Record<string, unknown>, from = "open") => {
    const { data: hit, error: bad } = await admin.from("max_pushes").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", r.id).eq("status", from).select("id");
    if (bad) throw new Error(bad.message);
    return !!hit?.length;
  };
  const in2 = workDateAfter(workDateAfter(today));
  for (const r of rows) {
    try {
      const close = async (status: string, answer: string) => { if (await save(r, { status, answer })) out.closed++; };
      const sub = r.subcontractors, mail = sub?.email?.trim().toLowerCase() ?? "", job = shortJobName(r.projects?.name ?? "the job"), ask = { kind: r.kind, job, trade: r.trade, words: r.words };
      if (!r.projects || !LIVE.includes(r.projects.status)) { await close("dropped", "The job is not open any more."); continue; }
      if (!sub || sub.is_active === false || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/.test(mail)) { await close("stuck", "No email on file for them."); continue; }
      if (!r.first_sent_at && !safeWords(r.words ?? "")) { await close("dropped", "The email said something he may not write by himself."); continue; }
      if (r.kind === "get_quote") {
        const over = await tradeSettled(admin, r);
        if (over) {
          // The line that only said we asked is not needed once the real one is there.
          if (r.quote_id && over.price !== r.quote_id) await admin.from("quote_requests").delete().eq("id", r.quote_id).is("amount", null).in("status", ["just_sent", "awaiting_reply"]);
          await close("done", over.price ? "The price is in." : "That trade is already awarded."); continue;
        }
      }
      if (r.first_sent_at && r.sent_at) {
        const { data: back, error: be } = await admin.from("inbox_emails").select("date,snippet").ilike("from_email", mail.replace(/[%_\\]/g, "\\$&")).gt("date", r.first_sent_at)
          .or([`project_id.eq.${r.project_id}`, ...(r.thread_id && /^\w+$/.test(r.thread_id) ? [`thread_id.eq.${r.thread_id}`] : [])].join(",")).order("date", { ascending: false }).limit(1);
        if (be) throw new Error(be.message);
        const said = back?.[0];
        if (said && r.kind === "ask_sub") { await close("done", `They wrote back ${todayET(new Date(said.date as string))}: ${String(said.snippet ?? "").slice(0, 250)}`); continue; }
        // They are on it. Give them two work days from what they wrote before asking again.
        if (said && workDateAfter(workDateAfter(todayET(new Date(said.date as string)))) > today) { await save(r, { next_on: workDateAfter(today), answer: `They wrote back: ${String(said.snippet ?? "").slice(0, 250)}` }); continue; }
        if (r.tries >= TIMES) { await close("stuck", `Emailed ${r.tries} times and no answer. Call them, or ask somebody else.`); continue; }
      }
      if (total >= A_DAY || (perSub.get(r.subcontractor_id) ?? 0) >= A_SUB) continue;
      const pm = (people.data ?? []).find((p) => p.id === r.projects!.assigned_pm), his = !pm?.email || JORGE_EMAILS.includes(pm.email.toLowerCase());
      const files = r.first_sent_at ? [] : await drawings(admin, r), cc = [...new Set([...(his ? [] : [pm!.email!.toLowerCase()]), RYAN])].join(", ");
      // Written down before it goes, so it can never go twice.
      if (!(await save(r, { status: "sending" }))) continue;
      total++; perSub.set(r.subcontractor_id, (perSub.get(r.subcontractor_id) ?? 0) + 1);
      let sent: { id: string; threadId: string };
      try {
        sent = await sendAs(admin, jorge.id as string, null, { name: sub.contact_name?.trim() || sub.company_name || "there", email: mail },
          [{ job, text: r.first_sent_at ? chaseMail(ask, r.tries) : firstMail(ask, his ? null : ((pm!.full_name as string | null)?.split(/\s+/)[0] ?? null)) }], cc,
          { subject: `${r.first_sent_at ? "Re: " : ""}${subjectOf(ask)}`, files, threadId: r.first_sent_at ? r.thread_id ?? undefined : undefined });
      } catch (bad) { await save(r, { status: "stuck", answer: `The email failed: ${why(bad)}` }, "sending"); continue; }
      out.sent.push(`${sub.company_name}, ${job}`);
      const now = new Date().toISOString(), names = files.map((f) => f.filename);
      await save(r, { status: "open", tries: r.tries + 1, sent_at: now, first_sent_at: r.first_sent_at ?? now, thread_id: r.thread_id ?? sent.threadId, next_on: in2, answer: `Emailed ${sub.company_name} ${today}${names.length ? ` with ${names.join(", ")}` : ""}, no answer yet.`.slice(0, 400) }, "sending");
      // So the job's Subs tab shows we asked.
      if (r.kind === "get_quote" && !r.first_sent_at) {
        const { data: q, error: ie } = await admin.from("quote_requests").insert({
          project_id: r.project_id, project_name: r.projects.name, subcontractor_id: r.subcontractor_id, subcontractor_name: sub.company_name ?? sub.contact_name ?? "Sub", trade: r.trade, scope_description: r.words, status: "awaiting_reply", sent_at: now, notes: "Max asked for this price by email.", created_by: jorge.id,
        }).select("id").single();
        if (ie) console.error("[calls] quote ask not on the job", ie.message); else await admin.from("max_pushes").update({ quote_id: q.id }).eq("id", r.id);
      }
    } catch (bad) { console.error("[calls] sub email", r.id, why(bad)); }
  }
  return out;
}

/** The drawings he picked, checked again: this job's, drawings, the latest set, and small enough to send. */
async function drawings(admin: Admin, r: Row): Promise<MailFile[]> {
  if (!r.file_ids?.length) return [];
  const [files, old] = await Promise.all([
    admin.from("project_files").select("filename,size,storage_path,storage_bucket,mime_type").in("id", r.file_ids.slice(0, 4)).eq("project_id", r.project_id).eq("category", "construction_drawings"),
    admin.from("project_file_overrides").select("file_key").eq("project_id", r.project_id).not("superseded_at", "is", null),
  ]);
  if (files.error ?? old.error) throw new Error((files.error ?? old.error)!.message);
  const gone = new Set((old.data ?? []).map((o) => o.file_key as string)), out: MailFile[] = [];
  let bytes = 0;
  for (const f of files.data ?? []) {
    if (MONEY_FILE.test(f.filename) || gone.has(`${(f.filename as string).toLowerCase()}|${f.size}`)) continue;
    let blob: Blob | null = null;
    for (const b of [...new Set([(f.storage_bucket as string | null) ?? "project-files", "project-files", "email-attachments"])]) { blob = (await admin.storage.from(b).download(f.storage_path)).data; if (blob) break; }
    // He said they are attached. Without them it does not go.
    if (!blob) throw new Error(`could not open ${f.filename}`);
    if ((bytes += blob.size) > MOST_BYTES) throw new Error("the drawings are too big to email");
    out.push({ filename: f.filename, mimeType: (f.mime_type as string | null) ?? "application/pdf", content: Buffer.from(await blob.arrayBuffer()).toString("base64") });
  }
  if (!out.length) throw new Error("none of the drawings can be sent");
  return out;
}
