"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Camera, Check, Keyboard, MapPin, Mic, Minus, Plus, Send, Square, Volume2, VolumeX, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSpeechRecognition } from "@/hooks/use-speech-recognition";
import { useSpokenReply } from "@/hooks/use-spoken-reply";
import { compressImage } from "@/lib/image/compress";
import { createClient } from "@/lib/supabase/client";
import { STORES } from "@/lib/materials/stores";
import {
  splitLine, type DraftItem, type JobOption, type OrderDraft, type Suggestion, type TalkReply, type TalkRequest, type TalkTurn,
} from "@/lib/materials/types";
import { cn } from "@/lib/utils";
import { MaterialArt, MaterialPicture } from "./material-art";
import { PickupTruck } from "./pickup-truck";
import styles from "./talk-to-order.module.css";

type SendResult = { number?: string; waitingOnPm?: boolean; error?: string };

interface TalkToOrderProps {
  jobs: JobOption[];
  initialJobId?: string | null;
  firstName?: string | null;
  onSend: (order: { projectId: string; said: string; draft: OrderDraft }) => Promise<SendResult>;
}

const EMPTY: OrderDraft = { items: [], neededBy: null, urgent: false, dropOff: null };
const SAVED = "penney-talk-order";
/** Quiet for this long after talking means they are done. */
const PAUSE_MS = 1700;
/** Nobody said anything: turn the mic off. */
const SILENCE_MS = 9000;

const day = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

async function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function TalkToOrder({ jobs, initialJobId = null, firstName, onSend }: TalkToOrderProps) {
  const [projectId, setProjectId] = useState<string | null>(initialJobId);
  const [draft, setDraft] = useState<OrderDraft>(EMPTY);
  const [turns, setTurns] = useState<TalkTurn[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [ready, setReady] = useState(false);
  const [phase, setPhase] = useState<"idle" | "thinking" | "sending" | "leaving" | "sent">("idle");
  const [sent, setSent] = useState<SendResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState("");
  const [muted, setMuted] = useState(false);
  const mic = useSpeechRecognition();
  const { speak, hush, unlock } = useSpokenReply();
  const photoInput = useRef<HTMLInputElement>(null);
  const answered = useRef(0);
  const restored = useRef(false);

  const job = jobs.find((j) => j.id === projectId) ?? null;
  const lastReply = [...turns].reverse().find((t) => t.role === "assistant")?.text;
  const busy = phase !== "idle";

  // An order survives a dropped call, a locked phone or a closed app.
  useEffect(() => {
    if (!restored.current) {
      restored.current = true;
      try {
        const saved = JSON.parse(localStorage.getItem(SAVED) ?? "null");
        if (saved?.draft?.items?.length && Date.now() - saved.at < 12 * 3600_000) {
          setDraft(saved.draft);
          setTurns(saved.turns ?? []);
          setProjectId((now) => now ?? (jobs.some((j) => j.id === saved.projectId) ? saved.projectId : null));
        }
      } catch { /* a bad save is the same as no save */ }
      return;
    }
    try {
      if (!draft.items.length) localStorage.removeItem(SAVED);
      else localStorage.setItem(SAVED, JSON.stringify({
        at: Date.now(), projectId, turns: turns.slice(-20),
        draft: { ...draft, items: draft.items.map((i) => ({ ...i, photoPreview: null })) },
      }));
    } catch { /* private mode */ }
  }, [draft, turns, projectId, jobs]);

  const talk = useCallback(async (
    said: string, photo: (TalkRequest["photo"] & { preview: string }) | null, byVoice: boolean,
  ) => {
    setError(null);
    setPhase("thinking");
    const heard: TalkTurn = { role: "user", text: said || "(photo)" };
    try {
      const response = await fetch("/api/materials/talk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId, said, turns: turns.slice(-12), draft,
          photo: photo && { mediaType: photo.mediaType, data: photo.data, path: photo.path },
        } satisfies TalkRequest),
      });
      const reply = (await response.json().catch(() => null)) as (TalkReply & { error?: string }) | null;
      if (!response.ok || !reply || reply.error) throw new Error(reply?.error);
      const known = new Map(draft.items.map((i) => [i.key, i]));
      setDraft({
        ...reply.draft,
        items: reply.draft.items.map((i) => ({
          ...i,
          photoPreview: photo && i.photoPath === photo.path && photo.path
            ? photo.preview : known.get(i.key)?.photoPreview ?? null,
        })),
      });
      setSuggestions(reply.suggestions);
      setReady(reply.readyToSend);
      if (reply.projectId) setProjectId(reply.projectId);
      setTurns((t) => [...t, heard, { role: "assistant", text: reply.say }]);
      setPhase("idle");
      if (!muted) await speak(reply.say);
      // Keep the conversation going hands-free until they say they are done.
      if (byVoice && !reply.readyToSend) mic.startListening();
    } catch (e) {
      setPhase("idle");
      setError((e instanceof Error && e.message && !/fetch|network/i.test(e.message)) ? e.message : "No signal. Your order is saved on this phone, try again.");
      if (said) { setTyped(said); setTyping(true); }
    }
  }, [draft, mic, muted, projectId, speak, turns]);

  // They stopped talking: close the mic. Nothing was said at all: close it too.
  const { isListening, transcript, sessionId, stopListening } = mic;
  useEffect(() => {
    if (!isListening) return;
    const timer = window.setTimeout(stopListening, transcript ? PAUSE_MS : SILENCE_MS);
    return () => window.clearTimeout(timer);
  }, [isListening, transcript, stopListening]);

  // The mic is fully closed and the last words are in: send that turn once.
  useEffect(() => {
    if (isListening || !sessionId || answered.current === sessionId) return;
    answered.current = sessionId;
    if (transcript.trim()) void talk(transcript.trim(), null, true);
  }, [isListening, sessionId, transcript, talk]);

  const tapMic = () => {
    if (isListening) return stopListening();
    hush();
    if (!muted) unlock();
    setError(null);
    mic.startListening();
  };

  const takePhoto = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setPhase("thinking");
    try {
      const small = await compressImage(file, 1280, 0.8);
      const path = `material-orders/${crypto.randomUUID()}.jpg`;
      const [data, upload] = await Promise.all([
        toBase64(small),
        createClient().storage.from("field-captures").upload(path, small, { contentType: "image/jpeg" }),
      ]);
      await talk("", { mediaType: "image/jpeg", data, path: upload.error ? null : path, preview: URL.createObjectURL(small) }, false);
    } catch {
      setPhase("idle");
      setError("That photo would not open. Take it again.");
    }
  };

  const change = (key: string, update: Partial<DraftItem>) =>
    setDraft((d) => ({ ...d, items: d.items.map((i) => (i.key === key ? { ...i, ...update } : i)) }));
  const remove = (key: string) => setDraft((d) => ({ ...d, items: d.items.filter((i) => i.key !== key) }));
  const addSuggestion = (s: Suggestion) => {
    setDraft((d) => ({
      ...d,
      items: [...d.items, {
        key: `extra-${crypto.randomUUID().slice(0, 8)}`, itemId: null, name: s.name, detail: s.detail, qty: s.qty, unit: s.unit,
        kind: s.kind, inShop: 0, store: null, note: null, thumbUrl: null, photoPath: null,
      }],
    }));
    setSuggestions((all) => all.filter((x) => x !== s));
  };

  const send = async () => {
    if (!projectId || !draft.items.length) return;
    hush();
    stopListening();
    setError(null);
    setPhase("sending");
    const result = await onSend({
      projectId, draft, said: turns.filter((t) => t.role === "user").map((t) => t.text).join("\n"),
    }).catch((): SendResult => ({ error: "No signal. Your order is saved on this phone, try again." }));
    if (result.error) {
      setPhase("idle");
      setError(result.error);
      return;
    }
    setSent(result);
    setPhase("leaving");
    window.setTimeout(() => { setPhase("sent"); setDraft(EMPTY); setTurns([]); setSuggestions([]); setReady(false); }, 1500);
  };

  const prompt = useMemo(() => {
    if (mic.isListening) return mic.transcript || "I'm listening...";
    if (lastReply) return lastReply;
    return `${firstName ? `${firstName}, what` : "What"} do you need${job ? "" : ", and for which job"}?`;
  }, [mic.isListening, mic.transcript, lastReply, firstName, job]);

  if (phase === "sent") {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-14 text-center">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-600 text-white"><Check className="h-8 w-8" /></span>
        <h2 className="text-2xl font-semibold text-balance">{sent?.waitingOnPm ? "Sent for an OK" : "Rick has it"}</h2>
        <p className="text-muted-foreground text-pretty">
          {sent?.waitingOnPm
            ? `Order ${sent.number} has things to buy, so the project manager OKs it first. Then it goes to Rick.`
            : `Order ${sent?.number} is on Rick's run. We'll tell you when it's delivered.`}
        </p>
        <Button size="lg" onClick={() => { setSent(null); setPhase("idle"); }}>Start another order</Button>
      </div>
    );
  }

  return (
    <div className="mx-auto grid w-full max-w-md grid-cols-[minmax(0,1fr)] gap-5 lg:max-w-5xl lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-10">
      {/* ── The conversation ── */}
      <section className="flex flex-col gap-4 lg:sticky lg:top-4 lg:self-start">
        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="talk-job">Job</label>
          <select
            id="talk-job" value={projectId ?? ""} onChange={(e) => setProjectId(e.target.value || null)} disabled={busy}
            className={cn("h-11 min-w-0 flex-1 rounded-lg border bg-background px-3 text-base font-medium", !projectId && "text-muted-foreground")}
          >
            <option value="">Which job?</option>
            {jobs.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
          </select>
          <Button
            variant="outline" size="icon" className="h-11 w-11 shrink-0" aria-pressed={muted}
            aria-label={muted ? "Turn the voice on" : "Turn the voice off"}
            onClick={() => { if (!muted) hush(); setMuted(!muted); }}
          >
            {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
          </Button>
        </div>

        <div className={cn(styles.road, "pt-6")}>
          <PickupTruck load={draft.items} leaving={phase === "leaving"} />
        </div>

        <div aria-live="polite" className="flex min-h-24 flex-col items-center justify-center text-center">
          {phase === "thinking" ? (
            <p className={cn(styles.thinking, "text-4xl font-bold leading-none text-primary")} aria-label="Working on it">
              <span>.</span><span>.</span><span>.</span>
            </p>
          ) : (
            <p className={cn("text-xl font-medium leading-snug text-balance", mic.isListening && !mic.transcript && "text-muted-foreground")}>{prompt}</p>
          )}
        </div>

        {(error || mic.error) && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error ?? mic.error}</p>}

        {typing ? (
          <form
            className="flex gap-2"
            onSubmit={(e) => { e.preventDefault(); const text = typed.trim(); if (!text || busy) return; setTyped(""); void talk(text, null, false); }}
          >
            <Input autoFocus aria-label="Type what you need" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="10 sheets of half inch CDX" className="h-12 text-base" />
            <Button type="submit" className="h-12" disabled={busy || !typed.trim()}>Add</Button>
            <Button type="button" variant="outline" size="icon" className="h-12 w-12 shrink-0" aria-label="Go back to talking" onClick={() => setTyping(false)}><Mic className="h-5 w-5" /></Button>
          </form>
        ) : (
          <div className="flex items-center justify-center gap-7 pb-2">
            <Button variant="outline" size="icon" className="h-13 w-13 rounded-full" disabled={busy} aria-label="Take a photo of what you need" onClick={() => photoInput.current?.click()}>
              <Camera className="h-5 w-5" />
            </Button>
            <button
              type="button" onClick={tapMic} disabled={busy || !mic.isSupported}
              aria-label={isListening ? "Done talking" : "Talk"}
              className={cn(styles.mic, isListening && styles.hot,
                "flex h-22 w-22 items-center justify-center rounded-full bg-primary text-primary-foreground transition-transform active:scale-95 focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-primary disabled:opacity-40")}
            >
              {isListening ? <Square className="h-7 w-7 fill-current" /> : <Mic className="h-9 w-9" />}
            </button>
            <Button variant="outline" size="icon" className="h-13 w-13 rounded-full" disabled={busy} aria-label="Type it" onClick={() => setTyping(true)}>
              <Keyboard className="h-5 w-5" />
            </Button>
          </div>
        )}
        <input ref={photoInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void takePhoto(e.target.files?.[0]); e.target.value = ""; }} />
      </section>

      {/* ── The order ── */}
      <section className="flex flex-col gap-4 pb-4">
        {!!job?.upcoming.length && !draft.items.length && (
          <div>
            <h2 className="mb-2 text-sm font-medium text-muted-foreground">Coming up at {job.name}</h2>
            <ul className="flex flex-col gap-2">
              {job.upcoming.map((step) => (
                <li key={step.name}>
                  <button
                    type="button" disabled={busy || isListening}
                    onClick={() => void talk(`What do I need for ${step.name} on ${day(step.start)}?`, null, false)}
                    className="flex w-full items-center gap-3 rounded-lg border px-3 py-3 text-left transition-colors hover:bg-muted disabled:opacity-50"
                  >
                    <CalendarDays className="h-5 w-5 shrink-0 text-primary" />
                    <span className="min-w-0 flex-1 font-medium leading-snug">{step.name}</span>
                    <span className="shrink-0 text-sm text-muted-foreground">{day(step.start)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {!!draft.items.length && (
          <>
            <ul className="flex flex-col gap-2">
              {draft.items.map((item) => <ItemCard key={item.key} item={item} disabled={busy} onChange={(u) => change(item.key, u)} onRemove={() => remove(item.key)} />)}
            </ul>

            {!!suggestions.length && (
              <div>
                <h2 className="mb-2 text-sm font-medium text-muted-foreground">Need these too?</h2>
                <ul className="flex flex-col gap-1.5">
                  {suggestions.map((s) => (
                    <li key={`${s.name}${s.detail}`}>
                      <button type="button" disabled={busy} onClick={() => addSuggestion(s)} className="flex w-full items-center gap-3 rounded-lg bg-muted px-3 py-2 text-left hover:bg-muted/70">
                        <MaterialArt kind={s.kind} className="h-9 w-9 shrink-0" />
                        <span className="min-w-0 flex-1 text-sm leading-snug"><span className="font-medium">{s.qty} {s.unit === "each" ? "" : `${s.unit} `}{s.name}</span>{s.detail && `, ${s.detail}`}<span className="block text-muted-foreground">{s.why}</span></span>
                        <Plus className="h-5 w-5 shrink-0 text-primary" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1 text-sm text-muted-foreground">Needed by
                <Input type="date" value={draft.neededBy ?? ""} onChange={(e) => setDraft((d) => ({ ...d, neededBy: e.target.value || null }))} className="h-11 text-base text-foreground" />
              </label>
              <label className="grid gap-1 text-sm text-muted-foreground">Leave it
                <span className="relative"><MapPin className="absolute left-3 top-3.5 h-4 w-4" />
                  <Input value={draft.dropOff ?? ""} maxLength={200} placeholder="Garage, front porch" onChange={(e) => setDraft((d) => ({ ...d, dropOff: e.target.value || null }))} className="h-11 pl-9 text-base text-foreground" />
                </span>
              </label>
            </div>
            <label className="flex items-center gap-3 text-base">
              <input type="checkbox" checked={draft.urgent} onChange={(e) => setDraft((d) => ({ ...d, urgent: e.target.checked }))} className="h-5 w-5 accent-[var(--primary)]" />
              This is urgent
            </label>

            <Button size="lg" className={cn("h-14 text-base", ready && "ring-4 ring-primary/30")} disabled={busy || !projectId} onClick={() => void send()}>
              <Send className="mr-2 h-5 w-5" />
              {phase === "sending" ? "Sending..." : !projectId ? "Pick the job first" : `Send ${draft.items.length} ${draft.items.length === 1 ? "item" : "items"} to Rick`}
            </Button>
          </>
        )}
      </section>
    </div>
  );
}

function ItemCard({ item, disabled, onChange, onRemove }: {
  item: DraftItem; disabled: boolean; onChange: (update: Partial<DraftItem>) => void; onRemove: () => void;
}) {
  const { shop, buy } = splitLine(item.qty, item.inShop);
  const known = STORES.some((s) => s.name === item.store);
  return (
    <li className={cn(styles.card, "flex gap-3 rounded-xl border bg-card p-3")}>
      <MaterialPicture kind={item.kind} src={item.photoPreview ?? item.thumbUrl} name={item.name} className="h-20 w-20" />
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 font-semibold leading-snug">{item.name}{item.detail && <span className="block text-sm font-normal text-muted-foreground">{item.detail}</span>}</p>
          <button type="button" aria-label={`Remove ${item.name}`} disabled={disabled} onClick={onRemove} className="-mr-2 -mt-2 flex h-10 w-10 items-center justify-center text-muted-foreground hover:text-foreground"><X className="h-4 w-4" /></button>
        </div>
        {item.note && <p className="text-sm text-muted-foreground">{item.note}</p>}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" className="h-9 w-9" disabled={disabled || item.qty <= 1} aria-label={`Fewer ${item.name}`} onClick={() => onChange({ qty: item.qty - 1 })}><Minus className="h-4 w-4" /></Button>
            <span className="min-w-14 text-center font-semibold tabular-nums">{item.qty}{item.unit !== "each" && <span className="ml-1 text-sm font-normal text-muted-foreground">{item.unit}</span>}</span>
            <Button variant="outline" size="icon" className="h-9 w-9" disabled={disabled} aria-label={`More ${item.name}`} onClick={() => onChange({ qty: item.qty + 1 })}><Plus className="h-4 w-4" /></Button>
          </div>
          <div className="flex min-w-0 grow basis-44 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            {shop > 0 && <span className="shrink-0 font-medium text-emerald-700 dark:text-emerald-400">{buy > 0 ? `${shop} in the shop, buy ${buy}` : "In the shop"}</span>}
            {buy > 0 && (
              <select aria-label={`Store for ${item.name}`} value={item.store ?? ""} disabled={disabled} onChange={(e) => onChange({ store: e.target.value || null })} className="h-9 w-full min-w-0 rounded-md border bg-background px-2">
                <option value="">Rick picks the store</option>
                {item.store && !known && <option value={item.store}>{item.store}</option>}
                {STORES.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
              </select>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}
