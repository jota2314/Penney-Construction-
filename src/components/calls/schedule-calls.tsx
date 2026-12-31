"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, HelpCircle, Loader2, Minus, Phone, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { lookNow, saveMyCell, setCallMode, type CallsData, type CallView } from "@/lib/actions/schedule-calls";
import { cn } from "@/lib/utils";
import { kindOf, stateOf } from "./call-state";
import { Texting } from "./texting";
import { VoicePicker } from "./voice-picker";
import { Switchboard, Wave } from "./switchboard";

const MODES = [
  { id: "off", label: "Off" }, { id: "jorge", label: "Only me" }, { id: "team", label: "Everybody" },
] as const;
const DISPLAY = "font-[family-name:var(--font-archivo)] font-extrabold tracking-tight";
const ET = "America/New_York";
const dateOf = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: ET });
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: ET });
const dayName = (d: string, long = true) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: long ? "long" : "short", month: long ? "long" : "short", day: "numeric", timeZone: "UTC" });
const hourName = (h: number) => `${h % 12 || 12}:05 ${h < 12 ? "AM" : "PM"}`;
const time12 = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const first = (n: string) => n.replace(/\s*\(.*?\)/, "").split(/\s+/)[0];
const names = (l: string[]) => (l.length > 3 ? `${l.slice(0, 2).join(", ")} and ${l.length - 2} more` : l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0]);
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function ScheduleCalls({ data }: { data: CallsData }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [looking, setLooking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [cell, setCell] = useState("");
  const [editCell, setEditCell] = useState(!data.phoneEnd);
  const [sure, setSure] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const conversation = useRef<HTMLElement>(null);

  const live = data.calls.some((c) => ["live", "ring"].includes(kindOf(c)));
  // Calls show up while the look is still dialing, so it keeps checking then too.
  useEffect(() => {
    if (!live && !looking) return;
    const t = setInterval(() => router.refresh(), live ? 2500 : 5000);
    return () => clearInterval(t);
  }, [live, looking, router]);

  // The last day anybody was called, each person once, by their newest call.
  const lastDay = data.calls[0] ? dateOf(data.calls[0].created_at) : null;
  const dayCalls = data.calls.filter((c) => dateOf(c.created_at) === lastDay);
  const seen = new Set<string>();
  const people = dayCalls.filter((c) => !seen.has(c.person_key) && seen.add(c.person_key)).slice(0, 8);
  const talking = people.filter((c) => kindOf(c) === "live"), ringing = people.filter((c) => kindOf(c) === "ring");
  const shown = data.calls.find((c) => c.id === picked) ?? talking[0] ?? data.calls.find((c) => c.transcript.length > 0 && kindOf(c) === "good") ?? data.calls[0] ?? null;

  const headline = looking && !live ? "Going over every job"
    : talking.length ? `On the phone with ${names(talking.map((c) => first(c.person_name)))}`
    : ringing.length ? `Calling ${names(ringing.map((c) => first(c.person_name)))}`
    : data.mode === "off" ? "Calling is off"
    : `Next calls ${data.next.date === data.today ? "at" : `${dayName(data.next.date).split(",")[0]} at`} ${hourName(data.next.hour)}`;
  const spoke = dayCalls.filter((c) => c.notes.length || kindOf(c) === "live").length;
  const tally = dayCalls.length
    ? `${lastDay === data.today ? "Today" : dayName(lastDay!).split(",")[0]}: ${many(dayCalls.length, "call")}, ${many(spoke, "person", "people")} talked, ${many(dayCalls.reduce((n, c) => n + c.notes.length, 0), "answer")} for the schedule.`
    : "Nobody has been called yet.";

  const pickMode = (mode: CallsData["mode"]) => {
    if (mode === data.mode) return setSure(false);
    if (mode === "team" && !sure) return setSure(true);
    setSure(false);
    start(async () => { const r = await setCallMode(mode); setMessage(r.error); router.refresh(); });
  };
  const look = async () => {
    setLooking(true);
    setMessage(null);
    try {
      const { error, result } = await lookNow();
      const parts = result ? [
        result.skipped, result.texted.length ? `Texted ${result.texted.join(", ")}.` : null, result.emailed.length ? `Emailed ${result.emailed.join(", ")}.` : null, result.noPhone.length ? `No phone number for ${result.noPhone.join(", ")}.` : null, ...result.failed,
        !result.skipped && !result.called.length && !result.texted.length && !result.emailed.length && !result.failed.length ? "Nothing needs a call right now." : null,
      ].filter(Boolean) : [];
      setMessage(error ?? (parts.join(" ") || null));
    } catch {
      setMessage("Lost the connection. Refresh to see if it called.");
    }
    setLooking(false);
    router.refresh();
  };
  const open = (id: string) => {
    setPicked(id);
    if (window.innerWidth < 1024) conversation.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const ready = !data.missing.length && !!data.phoneEnd && data.mode !== "off";

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-10">
      <section className="rounded-2xl border bg-card px-4 pb-7 pt-4 sm:px-8 sm:pb-9 sm:pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid grid-cols-3 rounded-xl bg-muted p-1" role="group" aria-label="Who it calls">
            {MODES.map((m) => (
              <button key={m.id} type="button" aria-pressed={data.mode === m.id} disabled={busy} onClick={() => pickMode(m.id)}
                className={cn("h-10 rounded-lg px-3 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring sm:px-5",
                  data.mode === m.id ? (m.id === "off" ? "bg-foreground text-background" : "bg-primary text-primary-foreground") : "text-muted-foreground hover:text-foreground")}>
                {m.label}
              </button>
            ))}
          </div>
          {editCell ? (
            <form className="flex gap-2" onSubmit={(e) => {
              e.preventDefault();
              start(async () => { const r = await saveMyCell(cell); setMessage(r.error); if (!r.error) { setEditCell(false); router.refresh(); } });
            }}>
              <Input type="tel" autoComplete="tel" aria-label="Your cell number" placeholder="Your cell number" value={cell} onChange={(e) => setCell(e.target.value)} />
              <Button type="submit" disabled={busy || !cell.trim()}>Save</Button>
            </form>
          ) : (
            <p className="text-sm text-muted-foreground">Your cell ends in {data.phoneEnd ?? cell.slice(-4)} <button type="button" className="ml-1 rounded text-foreground underline underline-offset-4" onClick={() => setEditCell(true)}>Change</button></p>
          )}
        </div>
        {sure && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-primary/50 bg-primary/10 p-3 text-sm">
            <span className="mr-auto font-medium">Start calling real crew, PMs and subs? Anyone with no phone number gets his questions by email, from your address.</span>
            <Button size="sm" variant="outline" onClick={() => setSure(false)}>Not yet</Button>
            <Button size="sm" disabled={busy} onClick={() => pickMode("team")}>Yes, call everybody</Button>
          </div>
        )}
        {data.missing.length > 0 && <p className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">The phone isn&apos;t connected yet. Missing in Vercel: {data.missing.join(", ")}</p>}

        <div className="mb-0 mt-8 flex flex-col items-center gap-3 text-center">
          <h2 className={cn(DISPLAY, "text-balance text-3xl leading-[1.05] sm:text-5xl")} aria-live="polite">{headline}</h2>
          <p className="text-sm text-muted-foreground sm:text-base">{tally}</p>
          <Button size="lg" className="mt-1 h-12 rounded-xl px-6 text-base" onClick={look} disabled={!ready || looking || live}>
            {looking ? <Loader2 className="mr-2 h-5 w-5 animate-spin" aria-hidden /> : <Phone className="mr-2 h-5 w-5" aria-hidden />}
            {looking ? "Deciding who to call" : live ? "On a call" : data.mode === "team" ? "Look and call now" : "Call me now"}
          </Button>
          <p className="max-w-prose text-sm text-muted-foreground" role="status">{message ?? (looking ? "This takes about a minute. People light up below as it dials." : "")}</p>
        </div>
        <Switchboard calls={people} looking={looking} picked={shown?.id ?? null} onPick={open} />
      </section>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-12">
        <Answers calls={data.calls} today={data.today} onPick={open} />
        {shown && <Conversation key={shown.id} ref={conversation} call={shown} />}
      </div>
      <Texting approved={data.texts.approved} on={data.texts.on} today={data.today} />
      <VoicePicker current={data.voice} ready={!data.missing.length && !!data.phoneEnd && !live} />
      {data.calls.length > 0 && <Log calls={data.calls} picked={shown?.id ?? null} onPick={open} />}
    </div>
  );
}

const COMING = {
  yes: { icon: Check, text: "Yes", look: "bg-emerald-600 text-white" },
  no: { icon: X, text: "No", look: "bg-destructive text-white" },
  maybe: { icon: HelpCircle, text: "Not sure", look: "bg-amber-400 text-black" },
  none: { icon: Minus, text: "Still open", look: "bg-muted text-muted-foreground" },
} as const;

/** What the calls found out, by day. The newest call wins for the same job and day. */
function Answers({ calls, today, onPick }: { calls: CallView[]; today: string; onPick: (id: string) => void }) {
  const seen = new Set<string>();
  const rows = calls.flatMap((c) => c.notes.map((n) => ({ ...n, who: first(c.person_name), id: c.id })))
    .filter((n) => n.day >= today && !seen.has(`${n.job}${n.day}`) && seen.add(`${n.job}${n.day}`));
  const days = [...new Set(rows.map((r) => r.day))].sort();
  return (
    <section>
      <h2 className={cn(DISPLAY, "text-2xl")}>What people said</h2>
      {!days.length && <p className="mt-3 text-muted-foreground">Answers land here as soon as somebody gives one, and go into tonight&apos;s schedule.</p>}
      {days.map((d) => (
        <div key={d} className="mt-5">
          <h3 className="border-b pb-2 font-semibold text-primary">{dayName(d)}</h3>
          <ul className="divide-y">
            {rows.filter((r) => r.day === d).sort((a, b) => (a.time || "99").localeCompare(b.time || "99")).map((r) => {
              const s = COMING[r.coming];
              return (
                <li key={r.job}>
                  <button type="button" onClick={() => onPick(r.id)} className="flex w-full gap-3 rounded-lg py-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span className={cn("mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full", s.look)}><s.icon className="h-4 w-4" strokeWidth={3} aria-hidden /></span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="text-base font-semibold">{r.job}</span>
                        <span className="text-sm font-semibold tabular-nums">{[s.text, r.time && time12(r.time), r.crew && many(r.crew, "person", "people")].filter(Boolean).join(", ")}</span>
                      </span>
                      {r.work && <span className="mt-1 block text-sm leading-relaxed">{r.work}</span>}
                      {r.needs && <span className="mt-1.5 block border-l-2 border-primary pl-2.5 text-sm leading-relaxed text-muted-foreground">{r.needs}</span>}
                      <span className="mt-1.5 block text-xs text-muted-foreground">From {r.who}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

function Conversation({ call, ref }: { call: CallView; ref: React.Ref<HTMLElement> }) {
  const box = useRef<HTMLDivElement>(null), k = kindOf(call), said = call.transcript.length;
  useEffect(() => { if (k === "live" && box.current) box.current.scrollTop = box.current.scrollHeight; }, [k, said]);
  return (
    <section ref={ref} className="scroll-mt-4 lg:sticky lg:top-0 lg:self-start">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className={cn(DISPLAY, "min-w-0 truncate text-2xl")}>{call.person_name}</h2>
        <span className={cn("shrink-0 text-sm", k === "live" ? "font-semibold text-primary" : "text-muted-foreground")}>{stateOf(call)}, {clock(call.created_at)}</span>
      </div>
      {call.why && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{call.why}</p>}
      {call.detail && <p className="mt-2 text-sm text-destructive">{call.detail}</p>}
      {!!call.orders?.length && (
        <div className="mt-3 text-sm">
          <p className="font-semibold">Asked him to do</p>
          <ul className="mt-1 flex flex-col gap-1">{call.orders.map((o) => <li key={o.id} className={cn("leading-relaxed", o.bad && "text-destructive")}>{o.text}</li>)}</ul>
        </div>
      )}
      <div ref={box} tabIndex={0} aria-label="What was said" className="mt-4 flex max-h-[65dvh] flex-col gap-2 overflow-y-auto rounded-2xl bg-muted/50 p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-4">
        {call.transcript.map((t, i) => (
          <p key={i} className={cn("max-w-[85%] rounded-2xl px-3.5 py-2 text-[15px] leading-snug", t.by === "agent" ? "self-start rounded-bl-md border bg-card" : "self-end rounded-br-md bg-primary text-primary-foreground")}>
            <span className="sr-only">{t.by === "agent" ? "Agent: " : `${first(call.person_name)}: `}</span>{t.text}
          </p>
        ))}
        {k === "live" && <p className="self-start px-2 py-1 text-primary"><Wave /><span className="sr-only">Still talking</span></p>}
        {!said && k !== "live" && (
          <div className="py-2 text-sm text-muted-foreground">
            <p>{k === "ring" ? "Ringing. It will ask:" : "Nothing was said. It wanted to ask:"}</p>
            <ul className="mt-2 flex flex-col gap-2 text-foreground">{call.items.map((x) => <li key={x.code}><b className="font-semibold">{x.job}.</b> {x.ask}</li>)}</ul>
          </div>
        )}
      </div>
    </section>
  );
}

const DOT = { live: "bg-primary", ring: "bg-primary/50", good: "bg-emerald-600", missed: "bg-foreground/25", bad: "bg-destructive" };
function Log({ calls, picked, onPick }: { calls: CallView[]; picked: string | null; onPick: (id: string) => void }) {
  return (
    <section>
      <h2 className={cn(DISPLAY, "text-2xl")}>Every call this week</h2>
      <ul className="mt-3 divide-y border-y">
        {calls.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onPick(c.id)} aria-pressed={picked === c.id}
              className={cn("grid w-full grid-cols-[auto_1fr_auto] items-center gap-x-3 px-2 py-3 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring md:grid-cols-[auto_11rem_1fr_auto]", picked === c.id && "bg-muted")}>
              <span aria-hidden className={cn("h-2.5 w-2.5 rounded-full", DOT[kindOf(c)])} />
              <span className="truncate font-semibold">{c.person_name}</span>
              <span className="hidden truncate text-muted-foreground md:block">{c.why}</span>
              <span className="text-right tabular-nums text-muted-foreground">{stateOf(c)}, {dayName(dateOf(c.created_at), false).split(",")[0]} {clock(c.created_at)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
