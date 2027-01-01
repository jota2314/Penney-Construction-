import "server-only";
import { CREW_EVENT_TYPE } from "@/lib/board/crew-board-data";
import { projectColor } from "@/lib/board/crew-colors";
import { revalidateSchedule } from "@/lib/schedule/revalidate";
import { addDays, etParts, etTimeLabel, todayET } from "@/lib/sub-portal/et-day";
import type { createAdminClient } from "@/lib/supabase/admin";
import { tidy, withoutMoney, WORK_MAX } from "@/lib/tomorrow/plan";
import { planContext } from "@/lib/tomorrow/propose";
import { workDateAfter } from "@/lib/tomorrow/run";
import { saidStop, wantsCall } from "./back-words";
import { cameLine, cameOf, canDo, isBoss, isHim } from "./can";
import { recentCalls, type CallRow } from "./log";
import { askByText, canText } from "./texts";
import { callMode, callVoice, canEmail, closeOldCalls, missed, officePeople, reachable, type Reach } from "./look";
import { openPushes, pushesOf } from "./push";
import { sendAs } from "./send-as";
import { brief, briefBoss, checkOrder, emailGate, spokenDay, type CallItem, type CanDo, type Order } from "./talk";
import { listenFor } from "./main-words";
import { placeCall } from "./twilio";

type Admin = ReturnType<typeof createAdminClient>;
const OPEN = 7, CLOSE = 20, AGENT = "Scheduling agent";
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const split = (keys: string[]) => ({
  employees: keys.filter((k) => k.startsWith("employee:")).map((k) => k.slice(9)), subs: keys.filter((k) => k.startsWith("sub:")).map((k) => k.slice(4)),
});

/** Changes the board and says what happened. Throws when it did not. */
async function changeBoard(admin: Admin, can: CanDo, o: Order): Promise<string> {
  const names = (keys: string[]) => keys.map((k) => can.people.find((p) => p.key === k)?.name.split(",")[0] ?? "somebody").join(", ");
  const now = new Date().toISOString(), who = split(o.who);
  if (o.kind === "add") {
    const work = tidy(withoutMoney(o.text), WORK_MAX) || "On site";
    const rows = (o.who.length ? o.who.map((k) => split([k])) : [{ employees: [], subs: [] }]).map((p) => ({
      project_id: o.projectId, name: work, start_date: o.day, end_date: o.day, planned_start_date: o.day, planned_end_date: o.day, status: "not_started", sort_order: 0,
      phase_scope: "daily", event_type: o.who.length ? CREW_EVENT_TYPE : "phase", is_manually_scheduled: true, color: projectColor(o.projectId!),
      assigned_employee_ids: p.employees, assigned_sub_ids: p.subs, is_confirmed: true, confirmed_at: now, confirmed_with: AGENT, created_by: can.profileId,
    }));
    const { data, error } = await admin.from("schedule_phases").insert(rows).select("id");
    if (error) throw new Error(error.message);
    o.before = { added: (data ?? []).map((d) => d.id) };
    let also = "";
    if (who.employees.length) {
      const { data: other } = await admin.from("schedule_phases").select("name, projects(name)").eq("phase_scope", "daily").eq("event_type", CREW_EVENT_TYPE).neq("status", "completed").neq("project_id", o.projectId!)
        .lte("start_date", o.day).gte("end_date", o.day).overlaps("assigned_employee_ids", who.employees).limit(3);
      if (other?.length) also = ` Somebody you just added is also on ${other.map((x) => (x.projects as unknown as { name: string } | null)?.name ?? "another job").join(" and ")} that day. Ask if they come off there.`;
    }
    return `Done. ${o.who.length ? names(o.who) : work} is on ${o.job} for ${spokenDay(o.day)}.${also}`;
  }
  const { data: row, error } = await admin.from("schedule_phases").select("*").eq("id", o.row!).eq("phase_scope", "daily").maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error("that line is not on the board any more");
  if (row.status === "completed") throw new Error("that line is already finished");
  o.before = { row };
  if (o.kind === "move") {
    const end = addDays(o.day, days(row.start_date, row.end_date ?? row.start_date));
    const { data, error: e } = await admin.from("schedule_phases").update({
      start_date: o.day, end_date: end, planned_start_date: o.day, planned_end_date: end, is_manually_scheduled: true, is_confirmed: true, confirmed_at: now, confirmed_with: AGENT,
    }).eq("id", row.id).eq("updated_at", row.updated_at).select("id");
    if (e || !data?.length) throw new Error(e?.message ?? "somebody changed that line just now");
    return `Done. ${row.name} at ${o.job} moved to ${spokenDay(o.day)}.`;
  }
  const employees = ((row.assigned_employee_ids ?? []) as string[]).filter((x) => !who.employees.includes(x)), subs = ((row.assigned_sub_ids ?? []) as string[]).filter((x) => !who.subs.includes(x));
  if (o.who.length && employees.length + subs.length === (row.assigned_employee_ids ?? []).length + (row.assigned_sub_ids ?? []).length) throw new Error("they are not on that line");
  const q = o.who.length && employees.length + subs.length
    ? admin.from("schedule_phases").update({ assigned_employee_ids: employees, assigned_sub_ids: subs }) : admin.from("schedule_phases").delete();
  const { data, error: e } = await q.eq("id", row.id).eq("updated_at", row.updated_at).select("id");
  if (e || !data?.length) throw new Error(e?.message ?? "somebody changed that line just now");
  return `Done. ${o.who.length ? names(o.who) : row.name} is off ${o.job} for ${spokenDay(row.start_date)}.`;
}


type World = { ctx: Awaited<ReturnType<typeof planContext>>; people: Reach[]; voice: Awaited<ReturnType<typeof callVoice>>; today: string; workDate: string; ahead: string[] };
async function lookAround(admin: Admin): Promise<World> {
  const today = todayET(), workDate = workDateAfter(today), ctx = await planContext(admin, { today, workDate }), ahead: string[] = [];
  const [known, office, voice] = await Promise.all([reachable(admin, ctx), officePeople(admin), callVoice(admin)]), people = [...known, ...office];
  for (let d = workDate; ahead.length < 6; d = workDateAfter(d)) ahead.push(d);
  return { ctx, people, voice, today, workDate, ahead };
}

/** Ring somebody because this caller asked. Gives back the new call's id. */
async function ring(admin: Admin, w: World, r: Pick<CallRow, "person_name">, key: string, slot: string, why: string, items: CallItem[], confirm?: string[]): Promise<string> {
  const who = w.people.find((p) => p.key === key), from = r.person_name.split(/\s+/)[0];
  if (!who?.phone) throw new Error("No number on file");
  const boss = isBoss(who) ? canDo(w.ctx, w.people, who, true, await canText(admin, w.people)) : null;
  const text = [brief({ name: who.name, role: who.role, today: w.today, workDate: w.workDate, now: etTimeLabel(new Date()), items, days: w.ahead, from: confirm ? undefined : from }), boss && briefBoss(boss, { confirm, came: cameOf(await recentCalls(admin, w.today, 0), who.key) })].filter(Boolean).join("\n\n");
  const { data, error: e } = await admin.from("schedule_calls").insert({ slot, person_key: key, person_name: who.name, role: who.role, work_date: w.workDate, why, items, brief: text, can_do: boss, status: "calling" }).select("id").single();
  if (e) throw new Error(e.message);
  try { const sid = await placeCall(who.phone, data.id as string, boss ? listenFor(boss.jobs.map((j) => j.job), boss.people.map((p) => p.name)) : items.map((i) => i.job), w.voice, !!boss); await admin.from("schedule_calls").update({ call_sid: sid }).eq("id", data.id); }
  catch (err) { await admin.from("schedule_calls").update({ status: "failed", detail: err instanceof Error ? err.message.slice(0, 200) : "unknown", updated_at: new Date().toISOString() }).eq("id", data.id); throw err; }
  return data.id as string;
}
const questions = (w: World, mine: Order[]): CallItem[] => mine.map((o, i) => ({ code: w.ctx.jobs.find((j) => j.p.id === o.projectId)?.ref ?? `X${i + 1}`, projectId: o.projectId ?? "", job: o.job || "General", ask: o.text, options: "" }));
/** From the mailbox of whoever asked, signed by them. */
async function emailFor(admin: Admin, w: World, r: CallRow, key: string, mine: Order[]) {
  const who = w.people.find((p) => p.key === key);
  if (!who || !canEmail(who)) throw new Error("No email on file");
  await sendAs(admin, r.can_do?.profileId ?? null, w.people.find((p) => p.key === r.person_key)?.phone ?? null, { name: who.name, email: who.email! }, mine.map((o) => ({ job: o.job, text: o.text })));
}
const why = (e: unknown) => (e instanceof Error ? e.message.slice(0, 200) : "unknown");
/** Questions for the same person asked one after the other go in one call. */
const GATHER = 6_000, CHECK = 5_000;

/**
 * What the live call uses. Everything gets done while they are still talking: the board right away, emails and calls in
 * the background. What comes back lands in news, and he tells them. Anything not started when they hang up is done by runOrders.
 */
export function takeOrders(admin: Admin, row: CallRow) {
  const can = row.can_do, orders: Order[] = [...(row.orders ?? [])], news: string[] = [];
  if (!can) return undefined;
  let over = false, world: Promise<World> | null = null, saving: Promise<boolean> = Promise.resolve(true);
  const working = new Set<Promise<void>>(), timers = new Map<string, ReturnType<typeof setTimeout>>();
  // One save at a time, so an older list can never land on top of a newer one.
  const save = () => (saving = saving.then(async () => {
    const { error } = await admin.from("schedule_calls").update({ orders }).eq("id", row.id);
    if (error) console.error("[calls] could not save an order", error.message);
    return !error;
  }, () => false));
  const look = () => (world ??= lookAround(admin).catch((e) => { world = null; throw e; }));
  const nameOf = (key: string) => can.people.find((p) => p.key === key)?.name.split(/[\s,]/)[0] ?? "somebody";
  const work = (job: () => Promise<void>) => { const p: Promise<void> = job().catch((e) => console.error("[calls] order broke", why(e))).finally(() => working.delete(p)); working.add(p); };
  /** Written down as handled before it goes out, so it can never go out twice. If that can't be saved, it waits. */
  const claim = async (mine: Order[]) => { for (const o of mine) { o.status = "done"; o.result = "Going out"; } if (await save()) return true; for (const o of mine) { o.status = "asked"; o.result = ""; } return false; };
  const attempt = async (mine: Order[], result: string, bad: string, run: () => Promise<void>) => {
    try { await run(); for (const o of mine) o.result = result; }
    catch (e) { for (const o of mine) { o.status = "failed"; o.result = why(e); } news.push(`${bad} It did not work: ${why(e)}.`); }
    await save();
  };
  const email = (o: Order) => work(async () => {
    const w = await look(), key = o.who[0];
    if (!(await claim([o]))) return;
    await attempt([o], "Emailed", `The email to ${nameOf(key)} did NOT go out.`, async () => { await emailFor(admin, w, row, key, [o]); news.push(`The email to ${nameOf(key)} went out.`); });
  });
  const call = (key: string) => {
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => { timers.delete(key); work(async () => {
      const w = await look();
      const { data: on, error } = await admin.from("schedule_calls").select("id").eq("person_key", key).in("status", ["calling", "talking"]).gte("updated_at", new Date(Date.now() - 6 * 60_000).toISOString()).limit(1);
      const mine = orders.filter((o) => o.kind === "call" && o.who[0] === key && o.status === "asked");
      // Already on the phone with us: they get this one after the call.
      if (over || error || on?.length || !mine.length || !(await claim(mine))) return;
      let id = "";
      await attempt(mine, "Called", `The call to ${nameOf(key)} did NOT go through.`, async () => { id = await ring(admin, w, row, key, `ask-${row.id}-${mine[0].id.slice(0, 8)}`, `${can.name} asked for this call.`, questions(w, mine)); });
      if (id) void watch(id);
    }); }, GATHER));
  };
  /** Follow the other call while this one goes on, to say how it went. */
  const watch = async (id: string) => {
    for (let i = 0; i < 60 && !over; i++) {
      await new Promise((r) => setTimeout(r, CHECK));
      const { data } = await admin.from("schedule_calls").select("*").eq("id", id).maybeSingle();
      if (data && ["done", "no_answer", "failed"].includes(data.status as string)) return void (over || news.push(`You just finished calling ${cameLine(data as unknown as CallRow)}`));
    }
  };

  const gate = emailGate();
  const act = async (asked: unknown, heard: number): Promise<string> => {
    const today = todayET(), plan = checkOrder(asked, can, today, addDays(today, 60)), emptyYes = (asked as { kind?: string; text?: string } | null)?.kind === "email" && !(asked as { text?: string }).text?.trim();
    if ("error" in plan && !emptyYes) return `NOT DONE. ${plan.error}`;
    const address = "order" in plan && plan.order.kind === "email" ? can.people.find((p) => p.key === plan.order.who[0]) : null;
    if (address && !address.email) return `NOT DONE. No email on file for ${address.name}.${address.phone ? " Offer to call instead." : ""}`;
    const g = can.sure ? gate(asked, heard) : { input: asked };
    if ("hold" in g) return g.hold;
    const r = checkOrder(g.input, can, today, addDays(today, 60));
    if ("error" in r) return `NOT DONE. ${r.error}`;
    const o: Order = { ...r.order, id: crypto.randomUUID(), at: new Date().toISOString(), status: "asked", result: "" };
    let answer: string;
    const person = can.people.find((p) => p.key === o.who[0]), first = person?.name.split(/[\s,]/)[0], { hour } = etParts(new Date()), closed = hour < OPEN || hour >= CLOSE;
    if (orders.length >= 20) return "NOT DONE. That's a lot for one call. The rest has to wait for the next one.";
    if (!can.sure) { o.status = "confirm"; answer = `Held. Say you'll call ${can.name} right back on their own number to confirm, then say bye and end the call.`; }
    else if (o.kind === "text") {
      if (!person!.text) return `NOT DONE. ${first} has not agreed to get texts.${person!.phone ? " Offer to call instead." : person!.email ? " Offer to email instead." : ""}`;
      if (closed) return `NOT DONE. It's too late or too early to text ${first}. Offer another time.`;
      answer = "Set. The text goes out when this call ends.";
    }
    else if (o.kind === "email") {
      answer = `Sending it now from ${can.name}'s own email, with their signature. Keep talking, you'll hear if it didn't go.`;
    }
    else if (o.kind === "call") {
      if (!person!.phone) return `NOT DONE. No number on file for ${first}. ${person!.email ? "Offer to email instead, and write text as the email." : "They can add it in the app."}`;
      if (closed) return `NOT DONE. It's too late or too early to ring ${first}. ${person!.email ? "Offer to email instead." : "Offer another time."}`;
      const { data: stop } = await admin.from("schedule_calls").select("id").eq("person_key", o.who[0]).eq("outcome", "stop").limit(1);
      if (stop?.length) return `NOT DONE. ${first} asked not to be called.${person!.email ? " Offer to email instead." : ""}`;
      answer = `Calling ${first} now on another line. Keep talking, you'll hear what they said if they finish first.`;
    } else {
      try { o.result = await changeBoard(admin, can, o); o.status = "done"; answer = o.result; if (o.projectId) revalidateSchedule(o.projectId); }
      catch (e) { o.status = "failed"; o.result = why(e); answer = `NOT DONE: ${o.result}`; }
    }
    orders.push(o);
    if (!(await save()) && o.status !== "done") { orders.splice(orders.indexOf(o), 1); return "NOT DONE. It did not save. Try once more."; }
    // Only the live app reaches people.
    if (o.status === "asked" && process.env.NODE_ENV === "production") { if (o.kind === "email") email(o); else if (o.kind === "call") call(o.who[0]); }
    return answer;
  };
  return {
    act, news,
    /** They hung up. Let what already started finish. */
    finish: async () => { over = true; for (const t of timers.values()) clearTimeout(t); await Promise.race([Promise.all([...working]), new Promise((r) => setTimeout(r, 25_000))]); await saving; },
  };
}

/** What this person said to us today, oldest first. */
const talksOf = (rows: CallRow[], key: string) => rows.filter((x) => x.person_key === key).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)).map((x) => x.transcript);

/** His computer finished after he hung up: ring him with it, once, and only when he asked for a call back. Otherwise he hears it when he calls. */
export async function computerCallBack(admin: Admin, id: string): Promise<string> {
  const { data: work, error } = await admin.from("computer_work").select("id,call_id,status,told_at,ended_at").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!work || work.told_at || !work.ended_at || Date.now() - Date.parse(work.ended_at as string) > 10 * 60_000) return "nothing to say";
  const { hour } = etParts(new Date());
  if (hour < OPEN || hour >= CLOSE) return "too early or too late to call";
  const today = todayET(), rows = await recentCalls(admin, today, 0), r = rows.find((x) => x.id === work.call_id);
  if (!r?.can_do?.sure) return "no such call";
  if (!wantsCall(r.transcript) || saidStop(talksOf(rows, r.person_key))) return "he did not ask for a call back";
  // Still talking to him, on this call or another: he hears it there.
  if (rows.some((x) => x.person_key === r.person_key && (x.status === "calling" || x.status === "talking") && Date.now() - Date.parse(x.updated_at) < 6 * 60_000)) return "he is on the phone";
  if (process.env.NODE_ENV !== "production") return "not here";
  // The slot can only be used once, so a second knock never rings him twice.
  await ring(admin, await lookAround(admin), r, r.person_key, `pc-${work.id}`, "His computer finished what he asked for.", [], []);
  return "called";
}

/** Max studied the business and something can't wait: ring Jorge, one time that day, on a work day. Off with app_settings max_morning_call = off. */
export async function studyCall(admin: Admin, id: string): Promise<string> {
  const { data: s, error } = await admin.from("max_study").select("id,day,status,today,ended_at,called_at").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  const today = todayET(), first = (s?.today as { say: string; urgent?: boolean }[] | undefined)?.[0];
  if (!s || s.status !== "done" || s.day !== today || s.called_at || !first?.urgent) return "nothing to call about";
  const { hour } = etParts(new Date());
  if (hour < OPEN || hour >= 12 || workDateAfter(addDays(today, -1)) !== today) return "not the time to call";
  const { data: set, error: e } = await admin.from("app_settings").select("value").eq("key", "max_morning_call").maybeSingle();
  if (e) throw new Error(e.message);
  if (set?.value?.trim().toLowerCase() === "off") return "he turned it off";
  const w = await lookAround(admin), him = w.people.find(isHim), rows = await recentCalls(admin, today, 0);
  if (!him?.phone) return "no number for him";
  // They already talked this morning: he brings it up there.
  if (rows.some((x) => x.person_key === him.key && Date.parse(x.created_at) > Date.parse(s.ended_at as string))) return "they already talked";
  if (process.env.NODE_ENV !== "production") return "not here";
  const { data: won, error: claim } = await admin.from("max_study").update({ called_at: new Date().toISOString() }).eq("id", id).is("called_at", null).select("id");
  if (claim) throw new Error(claim.message);
  if (!won?.length) return "already called";
  await ring(admin, w, { person_name: him.name }, him.key, `day-${today}`, `Something needs Jorge today: ${first.say}`.slice(0, 300), [], []);
  return "called";
}

/**
 * Jorge, 12/31: "Monday through Friday, work hours, until you accomplish it." Rings whoever runs the job about what is still
 * open on it. One talk a day each, one more try if they miss it. On only while app_settings max_push_calls = on.
 */
export async function pushCalls(admin: Admin): Promise<{ skipped?: string; called: string[] }> {
  const none = (skipped: string) => ({ skipped, called: [] as string[] }), at = new Date(), { hour } = etParts(at), today = todayET(at);
  if (hour < 8 || hour > 16 || workDateAfter(addDays(today, -1)) !== today) return none("not work hours");
  const { data: set, error } = await admin.from("app_settings").select("value").eq("key", "max_push_calls").maybeSingle();
  if (error) throw new Error(error.message);
  if (set?.value?.trim().toLowerCase() !== "on" || (await callMode(admin)) === "off") return none("off");
  if (process.env.NODE_ENV !== "production") return none("not here");
  const all = await openPushes(admin, today);
  if (!all.length) return none("nothing to push");
  const [w, rows, stops] = await Promise.all([lookAround(admin), recentCalls(admin, today, 0), admin.from("schedule_calls").select("person_key").eq("outcome", "stop")]);
  if (stops.error) throw new Error(stops.error.message);
  await closeOldCalls(admin, rows);
  const called: string[] = [], jorges = w.people.filter(isHim).flatMap((p) => p.profileId ?? []);
  for (const who of w.people.filter((p) => isBoss(p) && p.phone && p.profileId)) {
    const his = isHim(who), mine = pushesOf(all, his ? jorges : [who.profileId!], his), theirs = rows.filter((r) => r.person_key === who.key);
    if (!mine.length || stops.data?.some((s) => s.person_key === who.key)) continue;
    if (theirs.some((r) => ["planned", "calling", "talking"].includes(r.status))) continue;
    if (saidStop(talksOf(theirs, who.key))) continue;
    const tries = theirs.filter((r) => r.slot.startsWith("push-"));
    if (tries.some((r) => !missed(r)) || tries.length >= 2 || tries.some((r) => at.getTime() - Date.parse(r.created_at) < 110 * 60_000)) continue;
    // Jorge already had his morning call.
    if (his && theirs.some((r) => r.slot.startsWith("day-") && !missed(r))) continue;
    // The slot can only be used once, so two runs at the same time are one call.
    try { await ring(admin, w, { person_name: who.name }, who.key, `push-${today}-${tries.length + 1}`, `Still open: ${mine.map((p) => `${p.job}, ${p.goal}`).join("; ")}`.slice(0, 300), [], []); called.push(who.name); }
    catch (e) { console.error("[calls] push call failed", why(e)); }
  }
  return { called };
}

/** After a call: whatever they asked for that did not go out while they were talking. */
export async function runOrders(admin: Admin): Promise<{ called: number; texted: number; emailed: number; failed: number }> {
  const out = { called: 0, texted: 0, emailed: 0, failed: 0 }, at = new Date(), today = todayET(at);
  const rows = await recentCalls(admin, today, 0);
  const due = rows.filter((r) => (r.status === "done" || Date.now() - Date.parse(r.updated_at) > 7 * 60_000) && (r.orders ?? []).some((o) => (o.status === "asked" || o.status === "confirm") && Date.now() - Date.parse(o.at) < 2 * 3_600_000));
  if (!due.length || process.env.NODE_ENV !== "production") return out;
  const w = await lookAround(admin), { people, workDate } = w;
  for (const r of due) {
    const orders = structuredClone(r.orders), open = orders.filter((o) => o.status === "asked" || o.status === "confirm");
    const busy = (key: string) => rows.some((x) => x.person_key === key && x.id !== r.id && (x.status === "calling" || x.status === "talking") && Date.now() - Date.parse(x.updated_at) < 6 * 60_000);
    // Somebody who is on the phone with us already gets it on the next round.
    const go = open.filter((o) => !(o.kind === "call" && busy(o.who[0])));
    if (!go.length) continue;
    // Written down as handled before anything goes out, so two runs can never ring or email twice.
    for (const o of go) { o.status = "done"; o.result = "Going out"; }
    const { data: won, error } = await admin.from("schedule_calls").update({ orders, updated_at: new Date().toISOString() }).eq("id", r.id).eq("updated_at", r.updated_at).select("id");
    if (error) throw new Error(error.message);
    if (!won?.length) continue;
    const from = r.person_name.split(/\s+/)[0], held = r.can_do?.sure === false;
    const attempt = async (mine: Order[], result: string, run: () => Promise<void>) => {
      try { await run(); for (const o of mine) o.result = result; } catch (e) {
        out.failed++; for (const o of mine) { o.status = "failed"; o.result = e instanceof Error ? e.message.slice(0, 200) : "unknown"; }
      }
    };
    if (held) {
      const say = go.map((o) => [o.kind.replace("_", " "), o.who.map((k) => r.can_do!.people.find((p) => p.key === k)?.name.split(",")[0]).join(", "), o.job, o.row && r.can_do!.rows.find((x) => x.id === o.row)?.text, o.day, o.text].filter(Boolean).join(", "));
      await attempt(go, "Called back to confirm", async () => { await ring(admin, w, r, r.person_key, `back-${r.id}`, `Checking that it was really ${from} who called.`, [], say); out.called++; });
    } else {
      for (const key of new Set(go.filter((o) => o.kind === "call").map((o) => o.who[0]))) {
        const mine = go.filter((o) => o.kind === "call" && o.who[0] === key);
        await attempt(mine, "Called", async () => { await ring(admin, w, r, key, `ask-${r.id}-${mine[0].id.slice(0, 8)}`, `${from} asked for this call.`, questions(w, mine)); out.called++; });
      }
      for (const key of new Set(go.filter((o) => o.kind === "text").map((o) => o.who[0]))) {
        const mine = go.filter((o) => o.kind === "text" && o.who[0] === key), who = people.find((p) => p.key === key);
        await attempt(mine, "Texted", async () => {
          if (!who) throw new Error("Not on the list any more");
          await askByText(admin, who, { slot: `text-ask-${r.id}`, why: `${from} asked for this text.`, workDate, from, items: mine.map((o, i) => ({ code: `X${i + 1}`, projectId: o.projectId ?? "", job: o.job || "Schedule", ask: o.text, options: "", question: o.text })) });
          out.texted++;
        });
      }
      for (const key of new Set(go.filter((o) => o.kind === "email").map((o) => o.who[0]))) {
        const mine = go.filter((o) => o.kind === "email" && o.who[0] === key);
        await attempt(mine, "Emailed", async () => {
          await emailFor(admin, w, r, key, mine);
          out.emailed++;
        });
      }
    }
    await admin.from("schedule_calls").update({ orders }).eq("id", r.id);
  }
  return out;
}
