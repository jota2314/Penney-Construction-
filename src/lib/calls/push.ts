import "server-only";
import { JORGE_EMAILS } from "@/lib/auth/role-access";
import { sendChangeOrderToClient } from "@/lib/change-orders/service";
import { addDays, todayET } from "@/lib/sub-portal/et-day";
import { shortJobName } from "@/lib/subs/sub-digest";
import { awardQuoteWith } from "@/lib/subs/award";
import type { createAdminClient } from "@/lib/supabase/admin";
import { workDateAfter } from "@/lib/tomorrow/run";
import type { CallRow } from "./log";
import { pushBrief } from "./push-words";
import { sendAs } from "./send-as";
import { plainWords } from "./talk";

type Admin = ReturnType<typeof createAdminClient>;
const APP = "https://www.penneyconstruction.build", A_CALL = 3, GIVE_UP = 5, RYAN = "rpenney@penneyconstructioninc.com";
export interface Push {
  id: string; project_id: string; kind: "ask" | "send_change_order" | "award"; change_order_id: string | null; quote_id: string | null; goal: string; ask: string; why: string; status: string; answer: string | null; tries: number; to_name: string | null; to_email: string | null; next_on: string; created_at: string;
  job: string; pm: string | null;
  /** The price as the app has it right now, for an award. */
  quote?: { sub: string; subId: string; amount: number; trade: string };
}
const why = (e: unknown) => (e instanceof Error ? e.message.slice(0, 200) : "unknown");
const cut = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const save = async (admin: Admin, id: string, fields: Record<string, unknown>, from = "open") => {
  const { data, error } = await admin.from("max_pushes").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", id).eq("status", from).select("id");
  if (error) throw new Error(error.message);
  return !!data?.length;
};

/** Everything still to push today, each with the job's project manager as the app has it right now. Things that took care of themselves are closed. */
export async function openPushes(admin: Admin, today: string): Promise<Push[]> {
  const { data, error } = await admin.from("max_pushes").select("*, projects(name,assigned_pm)").in("kind", ["ask", "send_change_order", "award"]).eq("status", "open").lte("next_on", today).order("created_at").limit(60);
  if (error) throw new Error(error.message);
  const all = (data ?? []).map((r) => { const p = r.projects as unknown as { name: string; assigned_pm: string | null } | null; return { ...r, job: shortJobName(p?.name ?? "a job"), pm: p?.assigned_pm ?? null } as unknown as Push; });
  const rows = await stillToAward(admin, all), ids = rows.flatMap((r) => (r.kind === "send_change_order" && r.change_order_id ? [r.change_order_id] : []));
  if (!ids.length) return rows;
  const { data: cos, error: e } = await admin.from("change_orders").select("id,project_id,status,sent_to_client_at,client_signed_at,client_signature").in("id", ids);
  if (e) throw new Error(e.message);
  const out: Push[] = [];
  for (const r of rows) {
    if (r.kind !== "send_change_order") { out.push(r); continue; }
    const co = (cos ?? []).find((c) => c.id === r.change_order_id && c.project_id === r.project_id);
    // Never sent, or sent before he started on it and still not signed.
    if (co && ["draft", "submitted"].includes(co.status) && !co.client_signed_at && !co.client_signature && (!co.sent_to_client_at || Date.parse(co.sent_to_client_at) < Date.parse(r.created_at))) out.push(r);
    else await save(admin, r.id, { status: co ? "done" : "dropped", answer: co ? "It was already sent or signed." : "The change order is gone." });
  }
  return out;
}
/** Drops an award that is settled, and puts the price the app has now on the rest. */
async function stillToAward(admin: Admin, all: Push[]): Promise<Push[]> {
  const want = all.filter((p) => p.kind === "award");
  if (!want.length) return all;
  const { data, error } = await admin.from("quote_requests").select("id,project_id,subcontractor_id,subcontractor_name,trade,amount,status").in("id", want.flatMap((p) => p.quote_id ?? []));
  if (error) throw new Error(error.message);
  const out: Push[] = [];
  for (const p of all) {
    if (p.kind !== "award") { out.push(p); continue; }
    const q = (data ?? []).find((x) => x.id === p.quote_id && x.project_id === p.project_id);
    if (q && q.subcontractor_id && Number(q.amount) > 0 && ["just_sent", "awaiting_reply", "received", "in_progress"].includes(q.status)) out.push({ ...p, quote: { sub: q.subcontractor_name as string, subId: q.subcontractor_id as string, amount: Number(q.amount), trade: ((q.trade as string | null) ?? "work").replace(/_/g, " ") } });
    else await save(admin, p.id, { status: q ? "done" : "dropped", answer: q ? "That quote is already settled." : "The quote is gone." });
  }
  return out;
}
/** His own jobs only. A job with no project manager is Jorge's. */
export const pushesOf = (all: Push[], profileIds: string[], isJorge: boolean) => all.filter((p) => (p.pm ? profileIds.includes(p.pm) : isJorge)).slice(0, A_CALL);

/** What this person has open, for the call that is on now. Only for the four who run jobs, on a phone we know is theirs. */
export async function takePushes(admin: Admin, row: CallRow) {
  const can = row.can_do, me = can?.profileId;
  if (!can?.sure || can.lookOnly || !me) return undefined;
  const { data: p, error } = await admin.from("profiles").select("id,email,full_name,role").eq("id", me).maybeSingle();
  if (error) throw new Error(error.message);
  if (!p?.email || p.role === "field") return undefined;
  const his = JORGE_EMAILS.includes((p.email as string).toLowerCase());
  const ids = his ? ((await admin.from("profiles").select("id").in("email", JORGE_EMAILS)).data ?? []).map((x) => x.id as string).concat(me) : [me];
  const today = todayET(), mine = pushesOf(await openPushes(admin, today), ids, his);
  if (!mine.length) return undefined;
  const settled = new Set<string>(), calling = row.slot.startsWith("push-");
  // On a call he made, the first thing they say only answers "can you talk".
  let heardBy = row.slot.startsWith("in-") ? 0 : 1;
  const held = new Map<string, { words: string; heard: number }>();
  return {
    jobs: mine.map((x) => x.job),
    brief: pushBrief(can.name, mine, calling),
    async run(input: unknown, heard: number): Promise<string> {
      const i = (input ?? {}) as Record<string, unknown>, push = mine[Number(String(i.code ?? "").replace(/\D/g, "")) - 1], said = cut(i.said, 300);
      if (!push) return "No such code. Use one from the list.";
      if (settled.has(push.id)) return "That one is already settled. Go on.";
      try {
        const close = async (fields: Record<string, unknown>, answer: string) => { if (!(await save(admin, push.id, { ...fields, call_id: row.id }))) return "Somebody settled that one just now. Go on."; settled.add(push.id); return answer; };
        if (i.answer === "send") {
          if (push.kind !== "send_change_order") return "This one is not a change order. Do it with your other tools, then use push again with answer started or handled.";
          if (heard <= heardBy) return "NOT SENT. Ask about this one first, by itself, and wait for the yes.";
          if (process.env.NODE_ENV !== "production") return "NOT SENT. Only the live app sends.";
          // Taken before it goes out, so it can never go out twice.
          if (!(await save(admin, push.id, { status: "sending", call_id: row.id }))) return "Somebody settled that one just now. Go on.";
          heardBy = heard;
          try {
            const r = await sendChangeOrderToClient(admin, { profileId: p.id as string, name: (p.full_name as string | null) ?? can.name, email: p.email as string }, push.change_order_id!, APP);
            settled.add(push.id);
            await save(admin, push.id, { status: "done", answer: `Sent to ${r.to} on ${can.name}'s yes.` }, "sending").catch((e) => console.error("[calls] push sent but not closed", why(e)));
            return `SENT to the client from ${can.name}'s own email, with the PDF and the link to sign. Say so in a few words.`;
          } catch (e) {
            // It may have left before it broke, so he does not try it again by himself.
            settled.add(push.id);
            await save(admin, push.id, { status: "stuck", answer: `Sending failed: ${why(e)}` }, "sending").catch(() => {});
            return `NOT SENT, as far as I can tell: ${why(e)}. Say so straight, and that Jorge will hear about it. Don't try again.`;
          }
        }
        if (i.answer === "award") {
          const q = push.quote;
          if (push.kind !== "award" || !q) return "NOT AWARDED. There is no price to award on this one.";
          if (heard <= heardBy) return "NOT AWARDED. Ask about this one first, by itself, and wait for the yes.";
          if (process.env.NODE_ENV !== "production") return "NOT AWARDED. Only the live app does that.";
          const { data: link, error: le } = await admin.from("project_subcontractors").select("contract_amount").eq("project_id", push.project_id).eq("subcontractor_id", q.subId).maybeSingle();
          if (le) throw new Error(le.message);
          // An award replaces the sub's price on the job. If he already has one, a person adds them up.
          if (Number(link?.contract_amount) > 0 && Number(link!.contract_amount) !== q.amount) return `NOT AWARDED. ${q.sub} already has a price on this job, so this one has to be added in the app, on the job's Subs tab. Say so, then use push with answer started.`;
          if (!(await save(admin, push.id, { status: "sending", call_id: row.id }))) return "Somebody settled that one just now. Go on.";
          settled.add(push.id); heardBy = heard;
          const r = await awardQuoteWith(admin, push.quote_id!, false).catch((e) => ({ error: why(e) }));
          if (r.error) { await save(admin, push.id, { status: "stuck", answer: `The award failed: ${r.error}` }, "sending").catch(() => {}); return `NOT AWARDED: ${r.error}. Say so straight. Don't try again.`; }
          let told = "";
          try {
            const { data: s } = await admin.from("subcontractors").select("contact_name,company_name,email").eq("id", q.subId).maybeSingle();
            if (!s?.email) throw new Error("no email on file");
            await sendAs(admin, p.id as string, null, { name: s.contact_name?.trim() || s.company_name || "there", email: s.email.trim() }, [{ job: push.job, text: `We're going with you for the ${q.trade} at ${push.job}, per your quote. I'll get you the dates. If anything changed since you priced it, let me know now.` }], RYAN);
          } catch (e) { told = why(e); }
          await save(admin, push.id, { status: "done", answer: `Awarded to ${q.sub} on ${can.name}'s yes.${told ? ` The email to them did not go: ${told}` : " They were told by email."}` }, "sending").catch((e) => console.error("[calls] awarded but not closed", why(e)));
          return told ? `AWARDED to ${q.sub}, and it shows on the job. But the email telling them did NOT go: ${told}. Say both.` : `AWARDED to ${q.sub}, and it shows on the job. They got an email from ${can.name}, with Ryan on copy. Say so in a few words.`;
        }
        if (i.answer === "email") {
          if (!push.to_email) return "NOT SENT. There is nobody to email on this one. Use do_it for people on your list.";
          const was = held.get(push.id), words = cut(i.said, 900);
          if (words && plainWords(words) !== plainWords(was?.words ?? "")) { held.set(push.id, { words, heard }); return `NOT SENT YET. Read it to them word for word: "${words}" Say it goes to ${push.to_name}, and ask if you should send it. On their yes, use push again with answer email and said empty.`; }
          if (!was) return "NOT SENT YET. Write in said what the email says.";
          if (heard <= was.heard) return "NOT SENT YET. They have not answered you. Wait for the yes.";
          if (process.env.NODE_ENV !== "production") return "NOT SENT. Only the live app sends.";
          if (!(await save(admin, push.id, { status: "sending", call_id: row.id }))) return "Somebody settled that one just now. Go on.";
          settled.add(push.id); heardBy = heard;
          try { await sendAs(admin, p.id as string, null, { name: push.to_name ?? "", email: push.to_email }, [{ job: push.job, text: was.words }], RYAN); }
          catch (e) { await save(admin, push.id, { status: "stuck", answer: `The email failed: ${why(e)}` }, "sending").catch(() => {}); return `NOT SENT, as far as I can tell: ${why(e)}. Say so straight. Don't try again.`; }
          // It is done when the answer comes in. The morning study closes it, or he asks again in two work days.
          await save(admin, push.id, { status: "open", tries: 0, next_on: workDateAfter(workDateAfter(today)), answer: `Emailed ${push.to_name} on ${today}: ${was.words}`.slice(0, 400) }, "sending").catch((e) => console.error("[calls] push sent but not saved", why(e)));
          return `SENT to ${push.to_name} from ${can.name}'s own email, with Ryan on copy. Say so in a few words.`;
        }
        if (i.answer === "handled") return await close({ status: "done", answer: said || "They said it is handled." }, "Closed. Thank them in a few words.");
        if (i.answer === "no") return await close({ status: "no", answer: said || "They said no." }, "Dropped. Don't push it any more.");
        if (i.answer === "later" || i.answer === "started") {
          const next = workDateAfter(today), day = String(i.day ?? ""), on = /^\d{4}-\d{2}-\d{2}$/.test(day) && day > today && day <= addDays(today, 60) ? day : next;
          return await close({ next_on: on, answer: said || null, tries: 0 }, `Written down. You'll check on it ${on}.`);
        }
        return "answer must be send, award, handled, started, later or no.";
      } catch (e) { console.error("[calls] push", why(e)); return "That did not work, something broke on our end. Tell them straight and go on."; }
    },
    /** What nobody answered comes back the next work day. After a few of those, Jorge hears it is stuck. */
    async finish(missedThem: boolean) {
      if (!calling || missedThem) return;
      for (const x of mine) if (!settled.has(x.id)) await save(admin, x.id, x.tries + 1 >= GIVE_UP ? { status: "stuck", tries: x.tries + 1, call_id: row.id } : { tries: x.tries + 1, next_on: workDateAfter(today), call_id: row.id });
    },
  };
}
