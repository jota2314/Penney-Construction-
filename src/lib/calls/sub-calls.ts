import "server-only";
import { isNotificationTestMode } from "@/lib/notifications/test-mode";
import { addDays, etParts, etTimeLabel, todayET } from "@/lib/sub-portal/et-day";
import { shortJobName } from "@/lib/subs/sub-digest";
import type { createAdminClient } from "@/lib/supabase/admin";
import { workDateAfter } from "@/lib/tomorrow/run";
import { recentCalls, type CallRow } from "./log";
import { callMode, callVoice, closeOldCalls, missed, type Reach } from "./look";
import { askLine, subBrief } from "./sub-call-words";
import { LIVE, tradeSettled } from "./sub-mail";
import { brief, spokenDay } from "./talk";
import { phoneMissing, placeCall, usPhone } from "./twilio";

type Admin = ReturnType<typeof createAdminClient>;
/** A stop in case something goes wrong, not the plan. */
const A_DAY = 8, A_CALL = 3, TRIES = 2, GAP = 110 * 60_000;
interface Row {
  id: string; project_id: string; kind: string; trade: string | null; words: string | null; quote_id: string | null; thread_id: string | null; sent_at: string; subcontractor_id: string;
  projects: { name: string; status: string } | null; subcontractors: { company_name: string | null; contact_name: string | null; email: string | null; phone: string | null; is_active: boolean | null } | null;
}
const why = (e: unknown) => (e instanceof Error ? e.message.slice(0, 200) : "unknown");
const who = (r: Row) => r.subcontractors?.contact_name?.trim() || r.subcontractors?.company_name?.trim() || "there";

/** What we emailed subs about and still wait on. */
async function waitingOn(admin: Admin, sub?: string): Promise<Row[]> {
  let q = admin.from("max_pushes").select("*, projects(name,status), subcontractors(company_name,contact_name,email,phone,is_active)").in("kind", ["get_quote", "ask_sub"]).eq("status", "open").not("sent_at", "is", null);
  if (sub) q = q.eq("subcontractor_id", sub);
  const { data, error } = await q.order("created_at").limit(60);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as Row[]).filter((r) => r.projects && LIVE.includes(r.projects.status) && r.subcontractors && r.subcontractors.is_active !== false);
}
/** They wrote, or somebody is already talking on that email: nobody needs a call about it. */
async function moving(admin: Admin, r: Row): Promise<boolean> {
  if (r.kind === "get_quote" && (await tradeSettled(admin, r))) return true;
  const after = new Date(Date.parse(r.sent_at) + 2 * 60_000).toISOString(), mail = r.subcontractors!.email?.trim().toLowerCase(), thread = r.thread_id && /^\w+$/.test(r.thread_id) ? r.thread_id : null;
  const [a, b] = await Promise.all([
    thread ? admin.from("inbox_emails").select("id").eq("thread_id", thread).gt("date", after).limit(1) : { data: [], error: null },
    mail ? admin.from("inbox_emails").select("id,project_id").ilike("from_email", mail.replace(/[%_\\]/g, "\\$&")).gt("date", after).limit(30) : { data: [], error: null },
  ]);
  if (a.error ?? b.error) throw new Error((a.error ?? b.error)!.message);
  return !!a.data?.length || (b.data ?? []).some((m) => !m.project_id || m.project_id === r.project_id);
}

/**
 * Jorge, 12/31: "call the subs." A sub who did not answer the email gets a call from the next work day on, work days 8 to 4.
 * One call day for each email. On only while app_settings max_sub_calls = on.
 */
export async function callSubs(admin: Admin): Promise<{ skipped?: string; called: string[] }> {
  const none = (skipped: string) => ({ skipped, called: [] as string[] }), at = new Date(), { hour } = etParts(at), today = todayET(at);
  if (hour < 8 || hour > 15 || workDateAfter(addDays(today, -1)) !== today) return none("not work hours");
  const { data: set, error } = await admin.from("app_settings").select("value").eq("key", "max_sub_calls").maybeSingle();
  if (error) throw new Error(error.message);
  if (set?.value?.trim().toLowerCase() !== "on" || (await callMode(admin)) === "off") return none("off");
  if (process.env.NODE_ENV !== "production" || phoneMissing().length || (await isNotificationTestMode(admin))) return none("not here");
  const rows = (await waitingOn(admin)).filter((r) => todayET(new Date(r.sent_at)) < today && usPhone(r.subcontractors!.phone));
  if (!rows.length) return none("nobody to call");
  const [todays, past, stops, voice] = await Promise.all([
    recentCalls(admin, today, 0), admin.from("schedule_calls").select("person_key,items,created_at").like("slot", "sub-%").gte("created_at", `${addDays(today, -21)}T00:00:00Z`).limit(300),
    admin.from("schedule_calls").select("person_key").eq("outcome", "stop"), callVoice(admin),
  ]);
  if (past.error ?? stops.error) throw new Error((past.error ?? stops.error)!.message);
  await closeOldCalls(admin, todays);
  const called: string[] = [], days: string[] = [], workDate = workDateAfter(today);
  for (let d = workDate; days.length < 6; d = workDateAfter(d)) days.push(d);
  let left = A_DAY - todays.filter((r) => r.slot.startsWith("sub-")).length;
  for (const id of new Set(rows.map((r) => r.subcontractor_id))) {
    if (left <= 0) break;
    const key = `sub:${id}`, theirs = todays.filter((r) => r.person_key === key), ours = theirs.filter((r) => !r.slot.startsWith("in-")), tries = ours.filter((r) => r.slot.startsWith("sub-"));
    if (stops.data?.some((s) => s.person_key === key) || theirs.some((r) => ["planned", "calling", "talking", "texted"].includes(r.status))) continue;
    // One talk a day, whoever called whom. Somebody we missed gets one more try, later.
    if (theirs.some((r) => !missed(r)) || tries.length >= TRIES || ours.some((r) => at.getTime() - Date.parse(r.created_at) < GAP)) continue;
    try {
      const mine: Row[] = [];
      for (const r of rows.filter((x) => x.subcontractor_id === id)) {
        const before = (past.data ?? []).some((c) => c.person_key === key && Date.parse(c.created_at as string) > Date.parse(r.sent_at) && todayET(new Date(c.created_at as string)) < today && (c.items as { push?: string }[]).some((i) => i.push === r.id));
        if (mine.length < A_CALL && !before && !(await moving(admin, r))) mine.push(r);
      }
      if (!mine.length) continue;
      const name = who(mine[0]), items = mine.map((r, i) => ({ code: `J${i + 1}`, projectId: r.project_id, job: shortJobName(r.projects!.name), ask: askLine(r), options: "", push: r.id }));
      // The slot can only be used once, so two runs at the same time are one call.
      const { data, error: e } = await admin.from("schedule_calls").insert({
        slot: `sub-${today}-${tries.length + 1}`, person_key: key, person_name: name, role: "sub", work_date: workDate, why: `No answer to our email: ${items.map((i) => `${i.job}, ${i.ask}`).join(" ")}`.slice(0, 300), items, status: "calling",
        brief: brief({ name, role: "sub", today, workDate, now: etTimeLabel(at), items, days }),
      }).select("id").single();
      if (e) { if (e.code === "23505") continue; throw new Error(e.message); }
      left--;
      try {
        const sid = await placeCall(usPhone(mine[0].subcontractors!.phone)!, data.id as string, items.map((i) => i.job), voice);
        await admin.from("schedule_calls").update({ call_sid: sid }).eq("id", data.id);
        called.push(name);
      } catch (bad) { await admin.from("schedule_calls").update({ status: "failed", detail: why(bad), updated_at: new Date().toISOString() }).eq("id", data.id); throw bad; }
    } catch (bad) { console.error("[calls] sub call", id, why(bad)); }
  }
  return { called };
}

/** A sub calling us back who is not on any board yet, known by what we asked them for. */
export async function askedSub(admin: Admin, phone: string): Promise<Reach | null> {
  const r = (await waitingOn(admin)).find((x) => usPhone(x.subcontractors!.phone) === phone);
  return r ? { key: `sub:${r.subcontractor_id}`, code: "S0", name: who(r), role: "sub", phone, email: r.subcontractors!.email, profileId: null, label: `${r.subcontractors!.company_name ?? who(r)}, sub` } : null;
}

/** What this sub owes us, on the call that is on now: one we made for it, or one they made to us. */
export async function takeAsks(admin: Admin, row: CallRow) {
  const calling = row.slot.startsWith("sub-");
  if (row.can_do || !row.person_key.startsWith("sub:") || !(calling || row.slot.startsWith("in-"))) return undefined;
  const ids = calling ? row.items.flatMap((i) => (i as { push?: string }).push ?? []) : null;
  const mine = (await waitingOn(admin, row.person_key.slice(4))).filter((r) => !ids || ids.includes(r.id)).slice(0, A_CALL);
  if (!mine.length) return undefined;
  const settled = new Set<string>(), today = todayET(), first = row.person_name.split(/\s+/)[0];
  return {
    brief: subBrief(row.person_name, mine.map((r) => ({ kind: r.kind, job: shortJobName(r.projects!.name), trade: r.trade, words: r.words, emailed: spokenDay(todayET(new Date(r.sent_at))) })), calling),
    async run(input: unknown): Promise<string> {
      const i = (input ?? {}) as Record<string, unknown>, r = mine[Number(String(i.code ?? "").replace(/\D/g, "")) - 1], said = String(i.said ?? "").replace(/\s+/g, " ").trim().slice(0, 600), price = Math.round(Number(i.price) * 100) / 100 || 0, day = String(i.day ?? "");
      if (!r) return "No such code. Use one from the list.";
      if (settled.has(r.id)) return "That one is already written down. Go on.";
      if (!["got", "later", "no"].includes(i.answer as string)) return "answer must be got, later or no.";
      if (!said) return "NOT WRITTEN DOWN. Put in said what they told you.";
      const quote = r.kind === "get_quote", money = price > 0 ? `$${price.toLocaleString("en-US")}` : "";
      if (quote && i.answer === "got" && !money) return "NOT WRITTEN DOWN. Get the total first. If they don't have it yet, get the day they will, and use later.";
      const save = async (fields: Record<string, unknown>) => {
        const { data, error } = await admin.from("max_pushes").update({ ...fields, call_id: row.id, updated_at: new Date().toISOString() }).eq("id", r.id).eq("status", "open").select("id");
        if (error) throw new Error(error.message);
        // A promise for another day can still turn into the answer on this same call.
        if (data?.length && fields.status) settled.add(r.id);
        return !!data?.length;
      };
      try {
        if (i.answer === "later") {
          const next = workDateAfter(today), on = /^\d{4}-\d{2}-\d{2}$/.test(day) && day > today && day <= addDays(today, 30) ? workDateAfter(addDays(day, -1)) : next;
          return (await save({ next_on: on, answer: `On the phone ${today}: ${said}`.slice(0, 400) })) ? `Written down. You'll check on it ${spokenDay(on)}.` : "Somebody settled that one just now. Go on.";
        }
        const got = i.answer === "got", job = shortJobName(r.projects!.name), trade = (r.trade ?? "work").replace(/_/g, " ");
        if (!(await save({ status: got ? "done" : "no", answer: `On the phone ${today}: ${money ? `${money}. ` : ""}${said}`.slice(0, 700) }))) return "Somebody settled that one just now. Go on.";
        // Spoken only. It becomes a price we can award when it is in writing.
        if (money && r.quote_id) await admin.from("quote_requests").update({ notes: `Said ${money} on the phone ${today}, waiting for it in writing. ${said}` }).eq("id", r.quote_id).is("amount", null).then(({ error }) => { if (error) console.error("[calls] phone price not on the quote", error.message); });
        // The project manager hears it on his next call with Max, and decides.
        const { error } = await admin.from("max_pushes").insert({
          project_id: r.project_id, kind: "ask", status: "open", next_on: today, goal: `${row.person_name} answered on ${quote ? `the ${trade} price` : "our email"}`.slice(0, 200), why: `${row.person_name} said it on the phone ${today}. Not in writing yet.`,
          ask: (got ? `${first} told me on the phone${money ? `, ${money} for the ${trade}` : ""}: ${said} What do you want me to do with that?` : `${first} can't do it at ${job}: ${said} Who do you want me to ask?`).slice(0, 700),
        });
        if (error) { console.error("[calls] sub answer not passed on", error.message); await admin.from("max_pushes").update({ status: "open" }).eq("id", r.id); settled.delete(r.id); return "NOT WRITTEN DOWN. Try once more."; }
        return `Written down.${money ? " Ask them to answer our email with the same number, so it's in writing." : ""} Go on.`;
      } catch (e) { console.error("[calls] sub answer", why(e)); return "NOT WRITTEN DOWN. Something broke on our end. Try once more."; }
    },
  };
}
