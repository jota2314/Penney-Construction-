import "server-only";
import { CREW_EVENT_TYPE } from "@/lib/board/crew-board-data";
import { projectColor } from "@/lib/board/crew-colors";
import { revalidateSchedule } from "@/lib/schedule/revalidate";
import { addDays, etParts, etTimeLabel, todayET } from "@/lib/sub-portal/et-day";
import type { createAdminClient } from "@/lib/supabase/admin";
import { tidy, withoutMoney, WORK_MAX } from "@/lib/tomorrow/plan";
import { planContext } from "@/lib/tomorrow/propose";
import { workDateAfter } from "@/lib/tomorrow/run";
import { cameOf, canDo, isBoss } from "./can";
import { recentCalls, type CallRow } from "./log";
import { askByText, canText } from "./texts";
import { callVoice, canEmail, emailPerson, reachable } from "./look";
import { brief, briefBoss, checkOrder, spokenDay, type CallItem, type CanDo, type Order } from "./talk";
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

/** What the live call uses. Board changes happen now, calls and emails once they hang up. */
export function takeOrders(admin: Admin, row: CallRow) {
  const can = row.can_do, orders: Order[] = [...(row.orders ?? [])];
  if (!can) return undefined;
  return async (raw: unknown): Promise<string> => {
    const today = todayET(), r = checkOrder(raw, can, today, addDays(today, 60));
    if ("error" in r) return `NOT DONE. ${r.error}`;
    const o: Order = { ...r.order, id: crypto.randomUUID(), at: new Date().toISOString(), status: "asked", result: "" };
    let answer: string;
    const person = can.people.find((p) => p.key === o.who[0]), first = person?.name.split(/[\s,]/)[0];
    if (orders.length >= 20) return "NOT DONE. That's a lot for one call. The rest has to wait for the next one.";
    if (!can.sure) { o.status = "confirm"; answer = `Held. Say you'll call ${can.name} right back on their own number to confirm, then say bye and end the call.`; }
    else if (o.kind === "text") {
      const { hour } = etParts(new Date());
      if (!person!.text) return `NOT DONE. ${first} has not agreed to get texts.${person!.phone ? " Offer to call instead." : person!.email ? " Offer to email instead." : ""}`;
      if (hour < OPEN || hour >= CLOSE) return `NOT DONE. It's too late or too early to text ${first}. Offer another time.`;
      answer = "Set. The text goes out when this call ends.";
    }
    else if (o.kind === "call" || o.kind === "email") {
      const { hour } = etParts(new Date());
      if (o.kind === "call" && !person!.phone && person!.email) o.kind = "email";
      if (o.kind === "email" && !person!.email) return `NOT DONE. No email on file for ${first}${person!.phone ? ". Offer to call instead." : "."}`;
      if (o.kind === "call" && !person!.phone) return `NOT DONE. No number and no email on file for ${first}. They can add it in the app.`;
      if (o.kind === "call" && (hour < OPEN || hour >= CLOSE)) return `NOT DONE. It's too late or too early to ring ${first}. ${person!.email ? "Offer to email instead." : "Offer another time."}`;
      const { data: stop } = await admin.from("schedule_calls").select("id").eq("person_key", o.who[0]).eq("outcome", "stop").limit(1);
      if (o.kind === "call" && stop?.length) return `NOT DONE. ${first} asked not to be called.${person!.email ? " Offer to email instead." : ""}`;
      answer = o.kind === "email" && !person!.phone ? `Set. There's no number for ${first}, so it goes by email when this call ends.` : `Set. It goes out when this call ends.`;
    } else {
      try { o.result = await changeBoard(admin, can, o); o.status = "done"; answer = o.result; if (o.projectId) revalidateSchedule(o.projectId); }
      catch (e) { o.status = "failed"; o.result = e instanceof Error ? e.message.slice(0, 200) : "unknown"; answer = `NOT DONE: ${o.result}`; }
    }
    orders.push(o);
    const { error } = await admin.from("schedule_calls").update({ orders }).eq("id", row.id);
    if (error) { console.error("[calls] could not save an order", error.message); if (o.status !== "done") return "NOT DONE. It did not save. Try once more."; }
    return answer;
  };
}

/** After a call: make the calls and send the emails they asked for. */
export async function runOrders(admin: Admin): Promise<{ called: number; texted: number; emailed: number; failed: number }> {
  const out = { called: 0, texted: 0, emailed: 0, failed: 0 }, at = new Date(), today = todayET(at);
  const rows = await recentCalls(admin, today, 0);
  const due = rows.filter((r) => (r.status === "done" || Date.now() - Date.parse(r.updated_at) > 7 * 60_000) && (r.orders ?? []).some((o) => (o.status === "asked" || o.status === "confirm") && Date.now() - Date.parse(o.at) < 2 * 3_600_000));
  if (!due.length || process.env.NODE_ENV !== "production") return out;
  const workDate = workDateAfter(today), ctx = await planContext(admin, { today, workDate }), people = await reachable(admin, ctx), voice = await callVoice(admin);
  const ahead: string[] = [];
  for (let d = workDate; ahead.length < 6; d = workDateAfter(d)) ahead.push(d);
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
    const ring = async (key: string, slot: string, why: string, items: CallItem[], confirm?: string[]) => {
      const who = people.find((p) => p.key === key);
      if (!who?.phone) throw new Error("No number on file");
      const boss = isBoss(who) ? canDo(ctx, people, who, true, await canText(admin, people)) : null;
      const text = [brief({ name: who.name, role: who.role, today, workDate, now: etTimeLabel(at), items, days: ahead, from: confirm ? undefined : from }), boss && briefBoss(boss, { confirm, came: cameOf(rows, who.key) })].filter(Boolean).join("\n\n");
      const { data, error: e } = await admin.from("schedule_calls").insert({ slot, person_key: key, person_name: who.name, role: who.role, work_date: workDate, why, items, brief: text, can_do: boss, status: "calling" }).select("id").single();
      if (e) throw new Error(e.message);
      try { const sid = await placeCall(who.phone, data.id as string, items.map((i) => i.job), voice); await admin.from("schedule_calls").update({ call_sid: sid }).eq("id", data.id); }
      catch (err) { await admin.from("schedule_calls").update({ status: "failed", detail: err instanceof Error ? err.message.slice(0, 200) : "unknown", updated_at: new Date().toISOString() }).eq("id", data.id); throw err; }
      out.called++;
    };
    const attempt = async (mine: Order[], result: string, run: () => Promise<void>) => {
      try { await run(); for (const o of mine) o.result = result; } catch (e) {
        out.failed++; for (const o of mine) { o.status = "failed"; o.result = e instanceof Error ? e.message.slice(0, 200) : "unknown"; }
      }
    };
    if (held) {
      const say = go.map((o) => [o.kind.replace("_", " "), o.who.map((k) => r.can_do!.people.find((p) => p.key === k)?.name.split(",")[0]).join(", "), o.job, o.row && r.can_do!.rows.find((x) => x.id === o.row)?.text, o.day, o.text].filter(Boolean).join(", "));
      await attempt(go, "Called back to confirm", () => ring(r.person_key, `back-${r.id}`, `Checking that it was really ${from} who called.`, [], say));
    } else {
      for (const key of new Set(go.filter((o) => o.kind === "call").map((o) => o.who[0]))) {
        const mine = go.filter((o) => o.kind === "call" && o.who[0] === key);
        await attempt(mine, "Called", () => ring(key, `ask-${r.id}`, `${from} asked for this call.`, mine.map((o, i) => ({ code: ctx.jobs.find((j) => j.p.id === o.projectId)?.ref ?? `X${i + 1}`, projectId: o.projectId ?? "", job: o.job || "General", ask: o.text, options: "" }))));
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
        const mine = go.filter((o) => o.kind === "email" && o.who[0] === key), who = people.find((p) => p.key === key);
        await attempt(mine, "Emailed", async () => {
          if (!who || !canEmail(who)) throw new Error("No email on file");
          await emailPerson(admin, who, `Schedule question from ${from}`, `${from} asked me to send you this.`, mine.map((o) => ({ job: o.job || "Schedule", question: o.text })));
          out.emailed++;
        });
      }
    }
    await admin.from("schedule_calls").update({ orders }).eq("id", r.id);
  }
  return out;
}
