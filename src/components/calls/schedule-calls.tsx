"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { lookNow, saveMyCell, setCallMode, type CallsData, type CallView } from "@/lib/actions/schedule-calls";

const MODES = [
  { id: "off", label: "Off", text: "It calls nobody." },
  { id: "jorge", label: "Only me", text: "Every hour it looks at the jobs and calls your phone with what's open." },
  { id: "team", label: "Everybody", text: "Every hour it calls whoever it needs: crew, PMs and subs. Work days, 8 to 6." },
] as const;

export function ScheduleCalls({ data }: { data: CallsData }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [looking, setLooking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [cell, setCell] = useState("");
  const [editCell, setEditCell] = useState(!data.phoneEnd);
  const [sure, setSure] = useState(false);
  const live = data.calls.some((c) => c.status === "calling" || c.status === "talking");

  // While a call is going, what's said shows up here by itself.
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [live, router]);

  const pick = (mode: CallsData["mode"]) => {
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
        result.skipped, result.called.length ? `Calling ${result.called.join(", ")} now.` : null,
        result.noPhone.length ? `No phone number for ${result.noPhone.join(", ")}.` : null, ...result.failed,
      ].filter(Boolean) : [];
      setMessage(error ?? (parts.join(" ") || "Nothing needs a call right now."));
    } catch {
      setMessage("Lost the connection. Refresh to see if it called.");
    }
    setLooking(false);
    router.refresh();
  };
  const ready = !data.missing.length && !!data.phoneEnd && data.mode !== "off";

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
      {data.missing.length > 0 && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          The phone isn&apos;t connected yet. Missing in Vercel: {data.missing.join(", ")}
        </p>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">Who it calls</h2>
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Who it calls">
          {MODES.map((m) => (
            <Button key={m.id} variant={data.mode === m.id ? "default" : "outline"} aria-pressed={data.mode === m.id} disabled={busy} onClick={() => pick(m.id)}>{m.label}</Button>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">{MODES.find((m) => m.id === data.mode)?.text}</p>
        {sure && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
            <span className="mr-auto">Start calling real crew, PMs and subs?</span>
            <Button size="sm" variant="outline" onClick={() => setSure(false)}>Not yet</Button>
            <Button size="sm" disabled={busy} onClick={() => pick("team")}>Yes, call everybody</Button>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">Your cell</h2>
        {editCell ? (
          <form className="flex gap-2" onSubmit={(e) => {
            e.preventDefault();
            start(async () => { const r = await saveMyCell(cell); setMessage(r.error); if (!r.error) { setEditCell(false); router.refresh(); } });
          }}>
            <Input type="tel" autoComplete="tel" aria-label="Your cell number" placeholder="978 555 0100" value={cell} onChange={(e) => setCell(e.target.value)} />
            <Button type="submit" disabled={busy || !cell.trim()}>Save</Button>
          </form>
        ) : (
          <p className="text-sm">Ends in {data.phoneEnd ?? cell.slice(-4)} <button type="button" className="ml-2 underline underline-offset-4" onClick={() => setEditCell(true)}>Change</button></p>
        )}
      </section>

      <div className="flex flex-col gap-2">
        <Button size="lg" onClick={look} disabled={!ready || looking || live}>
          {looking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <Phone className="mr-2 h-4 w-4" aria-hidden />}
          {looking ? "Looking at every job…" : live ? "On a call" : data.mode === "team" ? "Look and call now" : "Call me now"}
        </Button>
        <p className="text-sm text-muted-foreground" role="status">{message ?? "It goes over every job first, so give it about a minute."}</p>
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">Calls this week</h2>
        {!data.calls.length && <p className="text-sm text-muted-foreground">None yet.</p>}
        {data.calls.map((c) => <Call key={c.id} call={c} />)}
      </section>
    </div>
  );
}

const STATE: Record<string, string> = {
  calling: "Ringing", talking: "Talking now", no_answer: "Didn't pick up", failed: "Didn't go through", planned: "About to call",
  settled: "Settled", partly: "Partly settled", busy: "Bad time", refused: "Didn't want to talk", stop: "Asked for no more calls",
  wrong_person: "Wrong person", voicemail: "Voicemail", emergency: "Somebody was hurt", hung_up: "Call dropped",
};
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const COMING = { yes: "Yes", no: "No", maybe: "Not sure", none: "" };

function Call({ call }: { call: CallView }) {
  const at = new Date(call.created_at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  const state = call.status === "done" ? STATE[call.outcome ?? ""] ?? "Done" : STATE[call.status];
  return (
    <article className="flex flex-col gap-2 rounded-xl border p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="font-semibold">{call.person_name}</h3>
        <span className="text-muted-foreground">{at}. {state}</span>
      </div>
      {call.why && <p className="text-muted-foreground">{call.why}</p>}
      {call.notes.map((n) => (
        <p key={`${n.job}${n.day}`}>
          <b>{n.job}, {day(n.day)}:</b> {[COMING[n.coming], n.time, n.crew && `${n.crew} people`, n.work].filter(Boolean).join(", ")}
          {n.needs && <span className="block">Needs: {n.needs}</span>}
        </p>
      ))}
      {call.detail && <p className="text-destructive">{call.detail}</p>}
      {call.transcript.length > 0 && (
        <details>
          <summary className="cursor-pointer py-1 font-medium">What was said</summary>
          <div className="mt-1 flex flex-col gap-1.5">
            {call.transcript.map((t, i) => <p key={i}><b>{t.by === "agent" ? "Agent" : call.person_name}:</b> {t.text}</p>)}
          </div>
        </details>
      )}
    </article>
  );
}
