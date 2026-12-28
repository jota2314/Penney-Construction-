"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSpeechRecognition } from "@/hooks/use-speech-recognition";
import { STORES } from "@/lib/materials/stores";
import type { HelperItem, HelperNeed, HelperReply, OrderDraft, TalkTurn } from "@/lib/materials/types";
import { cn } from "@/lib/utils";
import { MaterialPicture } from "./material-art";
import styles from "./talk-to-order.module.css";

const SAVED = "penney-buy-ahead";
const ASK = ["Where did we last buy joist hangers, and for how much?", "What is running low in the shop?", "What did we buy this week?"];
const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

interface Look { at: number; reply: HelperReply; ordered: string[] }

/** Rick's helper: what the schedule needs next, and answers off our own receipts. */
export function BuyAhead({ onSend }: {
  onSend: (order: { projectId: string; said: string; draft: OrderDraft }) => Promise<{ number?: string; error?: string }>;
}) {
  const [look, setLook] = useState<Look | null>(null);
  const [turns, setTurns] = useState<TalkTurn[]>([]);
  const [extra, setExtra] = useState<HelperNeed[]>([]);
  const [busy, setBusy] = useState<"look" | "ask" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const restored = useRef(false);
  const answered = useRef(0);
  const { isListening, transcript, sessionId, startListening, stopListening, isSupported, error: micError } = useSpeechRecognition();

  useEffect(() => {
    if (!restored.current) {
      restored.current = true;
      try {
        const saved = JSON.parse(localStorage.getItem(SAVED) ?? "null") as Look | null;
        if (saved && Date.now() - saved.at < 20 * 3600_000) setLook(saved);
      } catch { /* a bad save is the same as no save */ }
      return;
    }
    try { if (look) localStorage.setItem(SAVED, JSON.stringify(look)); } catch { /* private mode */ }
  }, [look]);

  const ask = useCallback(async (question: string | null) => {
    setError(null);
    setBusy(question ? "ask" : "look");
    try {
      const response = await fetch("/api/materials/helper", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, turns: question ? turns.slice(-8) : [] }),
      });
      const reply = (await response.json().catch(() => null)) as (HelperReply & { error?: string }) | null;
      if (!response.ok || !reply || reply.error) throw new Error(reply?.error);
      if (question) {
        setTurns((t) => [...t, { role: "user", text: question }, { role: "assistant", text: reply.say }]);
        setExtra(reply.needs);
        setTyped("");
      } else setLook({ at: Date.now(), reply, ordered: [] });
    } catch (e) {
      setError(e instanceof Error && e.message && !/fetch|network/i.test(e.message) ? e.message : "No signal. Try again.");
      if (question) setTyped(question);
    }
    setBusy(null);
  }, [turns]);

  useEffect(() => {
    if (!isListening) return;
    const timer = window.setTimeout(stopListening, transcript ? 1700 : 9000);
    return () => window.clearTimeout(timer);
  }, [isListening, transcript, stopListening]);
  useEffect(() => {
    if (isListening || !sessionId || answered.current === sessionId) return;
    answered.current = sessionId;
    if (transcript.trim()) void ask(transcript.trim());
  }, [isListening, sessionId, transcript, ask]);

  const needs = look?.reply.needs.filter((n) => !look.ordered.includes(n.key)) ?? [];
  const answer = turns.at(-1);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-10 pb-10 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:gap-12">
      <section>
        <h2 aria-live="polite" className={cn(styles.display, "text-[2.1rem] sm:text-5xl")}>
          {busy === "look" ? "Going through the schedule..." : !look ? "What to buy next" : needs.length === 1 ? "One thing to get ahead of" : needs.length ? `${needs.length} things to get ahead of` : "Nothing left to buy"}
        </h2>
        <p className="mt-2 max-w-prose text-pretty text-muted-foreground">
          {busy === "look" ? "Checking it against the shop, open orders and our receipts. About 20 seconds."
            : look?.reply.say ?? "I check the next two weeks of every job against the shop, open orders and our receipts, and tell you what is missing."}
        </p>
        <Button size="lg" variant={look ? "outline" : "default"} className="mt-4 h-14 px-6 text-base" disabled={!!busy} onClick={() => void ask(null)}>{look ? "Look again" : "Look ahead two weeks"}</Button>
        {look && <p className="mt-2 text-sm text-muted-foreground">Checked {new Date(look.at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}. Check sizes and counts before you buy.</p>}
        <ul className="mt-6 flex flex-col divide-y border-t empty:hidden">
          {needs.map((n) => <Need key={n.key} need={n} onSend={onSend} onOrdered={() => setLook((l) => l && { ...l, ordered: [...l.ordered, n.key] })} />)}
        </ul>
      </section>

      <section className="lg:sticky lg:top-0 lg:self-start">
        <h2 className="text-lg font-semibold">Ask anything about material</h2>
        <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (typed.trim() && !busy) void ask(typed.trim()); }}>
          <Input aria-label="Your question" value={isListening ? transcript || "I'm listening..." : typed} readOnly={isListening} onChange={(e) => setTyped(e.target.value)} placeholder="Where do we buy Zip tape?" className="h-14 text-base" />
          {typed.trim() && !isListening
            ? <Button type="submit" className="h-14 w-14 shrink-0" aria-label="Ask" disabled={!!busy}><Send className="h-5 w-5" /></Button>
            : <Button type="button" className="h-14 w-14 shrink-0" aria-label={isListening ? "Done talking" : "Talk"} disabled={!!busy || !isSupported} onClick={isListening ? stopListening : startListening}>
                {isListening ? <span className={styles.levels} aria-hidden="true"><span /><span /><span /><span /></span> : <Mic className="h-6 w-6" />}
              </Button>}
        </form>
        {(error || micError) && <p role="alert" className="mt-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error ?? micError}</p>}
        <div aria-live="polite">
          {busy === "ask" ? <p className="mt-5 text-lg text-muted-foreground">Looking through the receipts...</p>
            : answer && (
              <div className="mt-5">
                <p className="text-sm text-muted-foreground">{turns.at(-2)?.text}</p>
                <p className="mt-1 whitespace-pre-line text-pretty text-lg leading-relaxed">{answer.text}</p>
              </div>
            )}
        </div>
        {!!extra.length && <ul className="mt-4 flex flex-col divide-y border-t">{extra.map((n) => <Need key={n.key} need={n} onSend={onSend} onOrdered={() => setExtra((all) => all.filter((x) => x.key !== n.key))} />)}</ul>}
        {!turns.length && !busy && (
          <ul className="mt-3 divide-y">
            {ASK.map((q) => <li key={q}><button type="button" onClick={() => void ask(q)} className="min-h-12 w-full py-3 text-left hover:text-primary">{q}</button></li>)}
          </ul>
        )}
      </section>
    </div>
  );
}

function Need({ need, onSend, onOrdered }: {
  need: HelperNeed; onOrdered: () => void;
  onSend: (order: { projectId: string; said: string; draft: OrderDraft }) => Promise<{ number?: string; error?: string }>;
}) {
  const [items, setItems] = useState<(HelperItem & { typed: string })[]>(() => need.items.map((i) => ({ ...i, typed: i.qty ? String(i.qty) : "" })));
  const [state, setState] = useState<"idle" | "saving" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  const change = (index: number, update: Partial<HelperItem & { typed: string }>) => setItems((all) => all.map((x, i) => (i === index ? { ...x, ...update } : x)));
  const counted = items.filter((i) => Number(i.typed) > 0);

  const order = async () => {
    setState("saving");
    setError(null);
    const result = await onSend({
      projectId: need.projectId, said: `Buy ahead for ${need.step}`,
      draft: {
        neededBy: need.buyBy, urgent: false, dropOff: null,
        items: counted.map((i, n) => ({
          key: `ahead-${n}`, itemId: i.itemId, name: i.name, detail: i.detail, qty: Number(i.typed), unit: i.unit, kind: i.kind,
          inShop: i.inShop, store: i.store, note: null, thumbUrl: null, photoPath: null,
        })),
      },
    }).catch(() => ({ error: "No signal. That did not save, try again." }));
    if (result.error) { setState("idle"); setError(result.error); return; }
    // Anything he left blank stays here until somebody knows the count.
    if (counted.length < items.length) { setItems(items.filter((i) => !(Number(i.typed) > 0))); setState("idle"); } else { setState("sent"); onOrdered(); }
  };

  if (state === "sent") return null;
  return (
    <li className="py-6">
      <p className="text-xl font-semibold leading-snug">{need.job}</p>
      <p className="mt-0.5">{need.step}{need.stepDate && <span className="text-muted-foreground">, {day(need.stepDate)}</span>}</p>
      {need.buyBy && <p className="mt-1 font-semibold text-primary">Have it by {day(need.buyBy)}</p>}
      <p className="mt-1 max-w-prose text-pretty text-sm text-muted-foreground">{need.why}</p>
      <ul className="mt-3 flex flex-col">
        {items.map((i, index) => (
          <li key={`${i.name}${i.detail}`} className="flex items-start gap-3 py-2">
            <MaterialPicture kind={i.kind} name={i.name} className="h-20 w-20" />
            <div className="min-w-0 flex-1">
              <p className="font-medium leading-snug">{i.name}</p>
              {i.detail && <p className="text-sm leading-snug text-muted-foreground">{i.detail}</p>}
              {i.qtyFrom && <p className="text-sm leading-snug text-muted-foreground">Count from {i.qtyFrom}</p>}
              {i.inShop > 0
                ? <p className="mt-1 text-sm font-medium text-emerald-700 dark:text-emerald-400">{i.inShop} in the shop</p>
                : <select aria-label={`Store for ${i.name}`} value={i.store ?? ""} onChange={(e) => change(index, { store: e.target.value || null })} className="h-10 w-full min-w-0 bg-background text-sm text-muted-foreground"><option value="">Pick a store</option>{STORES.map((s) => <option key={s.name}>{s.name}</option>)}</select>}
            </div>
            <label className="w-20 shrink-0 text-center text-xs text-muted-foreground">
              <Input inputMode="decimal" aria-label={`How many ${i.name}`} value={i.typed} placeholder="?" onChange={(e) => change(index, { typed: e.target.value.replace(/[^\d.]/g, "") })} className="mb-1 h-12 px-1 text-center text-lg font-semibold text-foreground" />
              {i.typed ? i.unit === "each" ? "" : i.unit : "How many?"}
            </label>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
      <div className="mt-2 flex gap-2">
        <Button size="lg" className="h-12 flex-1 text-base" disabled={!counted.length || state === "saving"} onClick={() => void order()}>
          {state === "saving" ? "Saving..." : counted.length ? `Put ${counted.length === 1 ? "it" : `${counted.length} things`} on my run` : "Fill in how many first"}
        </Button>
        <Button size="lg" variant="ghost" className="h-12 text-muted-foreground" disabled={state === "saving"} onClick={onOrdered}>Got it already</Button>
      </div>
    </li>
  );
}
