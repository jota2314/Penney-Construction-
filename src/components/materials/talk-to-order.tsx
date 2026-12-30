"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, Keyboard, MapPin, Mic, Minus, Plus, Send, Truck, Undo2, Volume2, VolumeX, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSpeechRecognition } from "@/hooks/use-speech-recognition";
import { useSpokenReply } from "@/hooks/use-spoken-reply";
import { compressImage } from "@/lib/image/compress";
import { createClient } from "@/lib/supabase/client";
import { STORES } from "@/lib/materials/stores";
import {
  pickupEnds, splitLine, type DraftItem, type JobOption, type MaterialKind, type OrderDraft, type Suggestion, type TalkMode, type TalkReply, type TalkRequest, type TalkTurn,
} from "@/lib/materials/types";
import { cn } from "@/lib/utils";
import { MaterialPicture } from "./material-art";
import { Road } from "./road";
import styles from "./talk-to-order.module.css";

type SendResult = { number?: string; waitingOnPm?: boolean; alsoWithRick?: boolean; toShop?: boolean; error?: string };

interface TalkToOrderProps {
  jobs: JobOption[];
  initialJobId?: string | null;
  firstName?: string | null;
  onSend: (order: { projectId: string; said: string; draft: OrderDraft }) => Promise<SendResult>;
  /** Go look at the order that was just sent. */
  onTrack: () => void;
}

const EMPTY: OrderDraft = { items: [], neededBy: null, urgent: false, dropOff: null };
/** What the crew asks for most, as pictures. A tap starts the sentence. */
const COMMON: { kind: MaterialKind; name: string }[] = [
  { kind: "lumber", name: "Lumber and trim" }, { kind: "sheet", name: "Plywood" }, { kind: "fastener", name: "Screws and nails" },
  { kind: "tube", name: "Caulk and glue" }, { kind: "board", name: "Blueboard" }, { kind: "roll", name: "Tape and rolls" },
  { kind: "bucket", name: "Compound" }, { kind: "safety", name: "Safety" }, { kind: "tool", name: "Tools" },
];
/** What gets left on a job and has to come back. */
const LEFT_ON_JOBS: { kind: MaterialKind; name: string }[] = [
  { kind: "tool", name: "Ladder" }, { kind: "tool", name: "Tools" }, { kind: "lumber", name: "Leftover lumber" },
  { kind: "sheet", name: "Leftover plywood" }, { kind: "roll", name: "Plastic sheeting" }, { kind: "tool", name: "Scaffold" },
  { kind: "tool", name: "Shop vac" }, { kind: "tool", name: "Fence" }, { kind: "other", name: "Miscellaneous pile" },
];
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

export function TalkToOrder({ jobs, initialJobId = null, firstName, onSend, onTrack }: TalkToOrderProps) {
  const [projectId, setProjectId] = useState<string | null>(initialJobId);
  const [mode, setMode] = useState<TalkMode>("bring");
  const [draft, setDraft] = useState<OrderDraft>(EMPTY);
  const [turns, setTurns] = useState<TalkTurn[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [ready, setReady] = useState(false);
  const [phase, setPhase] = useState<"idle" | "thinking" | "sending" | "sent">("idle");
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
  // Two columns only once there is an order to put beside the conversation.
  const split = draft.items.length > 0;
  const onlyPickups = split && draft.items.every((i) => i.pickup);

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
          mode, projectId, said, turns: turns.slice(-12), draft,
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
  }, [draft, mic, mode, muted, projectId, speak, turns]);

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
    setSent({ ...result, toShop: draft.items.every((i) => i.pickup && !pickupEnds(i.pickup, projectId).to) });
    setPhase("sent");
    setDraft(EMPTY);
    setTurns([]);
    setSuggestions([]);
    setReady(false);
  };

  const prompt = useMemo(() => {
    if (mic.isListening) return mic.transcript || "I'm listening...";
    if (lastReply) return lastReply;
    if (mode === "take") return job ? `What should Rick pick up at ${job.name}?` : "What should Rick pick up, and at which job?";
    return `${firstName ? `${firstName}, what` : "What"} do you need${job ? "" : ", and for which job"}?`;
  }, [mic.isListening, mic.transcript, lastReply, firstName, job, mode]);

  if (phase === "sent" && sent) {
    return (
      <div className="mx-auto w-full max-w-2xl py-4">
        <h2 className={cn(styles.display, "text-4xl sm:text-5xl")}>{sent.waitingOnPm ? "Sent for an OK" : "Rick has it"}</h2>
        <p className="mb-8 mt-3 max-w-md text-pretty text-muted-foreground">
          {sent.waitingOnPm
            ? "It has things to buy, so the project manager OKs it first. Then it goes to Rick."
            : "We'll tell you when he's on the way."}{sent.alsoWithRick && " Rick already has the pickup."} {sent.number}.
        </p>
        <Road step={sent.waitingOnPm || sent.toShop ? 1 : 2} pickup={sent.toShop} />
        <div className="mt-10 grid gap-3 sm:grid-cols-2">
          <Button size="lg" className="h-14 text-base" onClick={onTrack}>Follow it</Button>
          <Button size="lg" variant="outline" className="h-14 text-base" onClick={() => { setSent(null); setPhase("idle"); }}>Ask for something else</Button>
        </div>
      </div>
    );
  }

  return (
    <div className={cn("mx-auto grid w-full grid-cols-[minmax(0,1fr)] gap-6",
      split ? "lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-12" : "max-w-2xl")}>
      {/* ── The conversation ── */}
      <section className={cn("flex flex-col gap-5", split && "lg:sticky lg:top-0 lg:self-start")}>
        <div role="group" aria-label="What should Rick do?" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
          {([["bring", "Bring to a job"], ["take", "Pick up from a job"]] as const).map(([value, label]) => (
            <button
              key={value} type="button" aria-pressed={mode === value} disabled={busy || isListening} onClick={() => setMode(value)}
              className={cn("flex h-12 items-center justify-center gap-2 rounded-md px-1 text-sm font-semibold sm:text-base", mode === value ? "bg-background shadow-sm" : "text-muted-foreground")}
            >
              {value === "bring" ? <Truck className="h-5 w-5 shrink-0" /> : <Undo2 className="h-5 w-5 shrink-0" />}{label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="talk-job">Job</label>
          <select
            id="talk-job" value={projectId ?? ""} onChange={(e) => setProjectId(e.target.value || null)} disabled={busy}
            className={cn("h-12 min-w-0 flex-1 rounded-lg border bg-background px-3 text-base font-medium", !projectId && "text-muted-foreground")}
          >
            <option value="">Pick a job, or just say it</option>
            {jobs.filter((j) => !j.finished || mode === "take" || j.id === projectId).map((j) => <option key={j.id} value={j.id}>{j.name}{j.finished ? " (finished)" : ""}</option>)}
          </select>
          <Button
            variant="ghost" size="icon" className="h-12 w-12 shrink-0" aria-pressed={muted}
            aria-label={muted ? "Turn the voice on" : "Turn the voice off"}
            onClick={() => { if (!muted) hush(); setMuted(!muted); }}
          >
            {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
          </Button>
        </div>

        <p aria-live="polite" className={cn(styles.display, split || lastReply || isListening ? "text-[1.6rem] sm:text-3xl" : "text-[2.6rem] sm:text-6xl")}>
          {phase === "thinking" ? "Writing it down..." : prompt}
        </p>

        {(error || mic.error) && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error ?? mic.error}</p>}

        {typing ? (
          <form
            className="flex gap-2"
            onSubmit={(e) => { e.preventDefault(); const text = typed.trim(); if (!text || busy) return; setTyped(""); void talk(text, null, false); }}
          >
            <Input autoFocus aria-label="Type what you need" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={mode === "take" ? "The step ladder in the garage" : "10 sheets of half inch CDX"} className="h-16 text-base" />
            <Button type="submit" className="h-16 px-5 text-base" disabled={busy || !typed.trim()}>Add</Button>
            <Button type="button" variant="outline" className="h-16 w-14 shrink-0" aria-label="Go back to talking" onClick={() => setTyping(false)}><Mic className="h-6 w-6" /></Button>
          </form>
        ) : (
          <div className="flex gap-2">
            <button
              type="button" onClick={tapMic} disabled={busy || !mic.isSupported}
              aria-label={isListening ? "Done talking" : "Talk"}
              className={cn("flex h-16 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg text-lg font-semibold transition-colors active:brightness-90 focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-primary disabled:opacity-50",
                isListening ? "bg-foreground text-background" : "bg-primary text-primary-foreground")}
            >
              {isListening
                ? <><span className={styles.levels} aria-hidden="true"><span /><span /><span /><span /></span>Tap when done</>
                : <><Mic className="h-6 w-6" />{split ? "Say more" : "Tap and talk"}</>}
            </button>
            <Button variant="outline" className="h-16 w-16 shrink-0 flex-col gap-1 text-sm" disabled={busy} aria-label="Take a photo of what you need" onClick={() => photoInput.current?.click()}>
              <Camera className="h-5 w-5" />Photo
            </Button>
            <Button variant="outline" className="h-16 w-16 shrink-0 flex-col gap-1 text-sm" disabled={busy} aria-label="Type it" onClick={() => setTyping(true)}>
              <Keyboard className="h-5 w-5" />Type
            </Button>
          </div>
        )}
        <input ref={photoInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void takePhoto(e.target.files?.[0]); e.target.value = ""; }} />
      </section>

      {/* ── The order ── */}
      <section className="flex flex-col gap-8 pb-4">
        {!split && mode === "bring" && !!job?.upcoming.length && (
          <div>
            <h2 className="mb-1 text-lg font-semibold">Coming up on this job</h2>
            <ul className="divide-y">
              {job.upcoming.map((step) => (
                <li key={step.name}>
                  <button
                    type="button" disabled={busy || isListening}
                    onClick={() => void talk(`What do I need for ${step.name} on ${day(step.start)}?`, null, false)}
                    className="flex w-full items-baseline gap-4 py-3 text-left hover:text-primary disabled:opacity-50"
                  >
                    <span className="min-w-0 flex-1 font-medium leading-snug">{step.name}</span>
                    <span className="shrink-0 text-sm text-muted-foreground">{day(step.start)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!split && (
          <ul className="grid grid-cols-3 gap-x-3 gap-y-5">
            {(mode === "take" ? LEFT_ON_JOBS : COMMON).map((c) => (
              <li key={c.name}>
                <button type="button" disabled={busy || isListening} onClick={() => { setTyped(`${c.name}: `); setTyping(true); }} className="block w-full text-left disabled:opacity-50">
                  <MaterialPicture kind={c.kind} name={c.name} className="aspect-square w-full" />
                  <span className="mt-1.5 block text-sm font-medium leading-snug">{c.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {split && (
          <>
            <ul className="grid grid-cols-2 gap-x-4 gap-y-7">
              {draft.items.map((item) => <ItemCard key={item.key} item={item} jobs={jobs} projectId={projectId} disabled={busy} onChange={(u) => change(item.key, u)} onRemove={() => remove(item.key)} />)}
            </ul>

            {!!suggestions.length && (
              <div>
                <h2 className="mb-1 text-lg font-semibold">Need these too?</h2>
                <ul className="divide-y">
                  {suggestions.map((s) => (
                    <li key={`${s.name}${s.detail}`}>
                      <button type="button" disabled={busy} onClick={() => addSuggestion(s)} className="flex w-full items-center gap-3 py-3 text-left">
                        <MaterialPicture kind={s.kind} name={s.name} className="h-14 w-14" />
                        <span className="min-w-0 flex-1 text-sm leading-snug"><span className="font-medium">{s.qty} {s.unit === "each" ? "" : `${s.unit} `}{s.name}</span>{s.detail && `, ${s.detail}`}<span className="block text-muted-foreground">{s.why}</span></span>
                        <span className="flex h-11 items-center gap-1 text-sm font-semibold text-primary"><Plus className="h-5 w-5" />Add</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-3">
                <label className="grid gap-1 text-sm text-muted-foreground">{onlyPickups ? "Get it by" : "Needed by"}
                  <Input type="date" value={draft.neededBy ?? ""} onChange={(e) => setDraft((d) => ({ ...d, neededBy: e.target.value || null }))} className="h-12 text-base text-foreground" />
                </label>
                <label className="grid gap-1 text-sm text-muted-foreground">{onlyPickups ? "Where on the job" : "Leave it"}
                  <span className="relative"><MapPin className="absolute left-3 top-4 h-4 w-4" />
                    <Input value={draft.dropOff ?? ""} maxLength={200} placeholder="Garage" onChange={(e) => setDraft((d) => ({ ...d, dropOff: e.target.value || null }))} className="h-12 pl-9 text-base text-foreground" />
                  </span>
                </label>
              </div>
              <label className="flex min-h-11 items-center gap-3 text-base">
                <input type="checkbox" checked={draft.urgent} onChange={(e) => setDraft((d) => ({ ...d, urgent: e.target.checked }))} className="h-6 w-6 accent-[var(--primary)]" />
                This is urgent
              </label>
              <Button size="lg" className={cn("h-16 text-lg", ready && "ring-4 ring-primary/30")} disabled={busy || !projectId} onClick={() => void send()}>
                <Send className="mr-2 h-5 w-5" />
                {phase === "sending" ? "Sending..." : !projectId ? "Pick the job first" : `Send ${draft.items.length} ${draft.items.length === 1 ? "item" : "items"} to Rick`}
              </Button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function ItemCard({ item, jobs, projectId, disabled, onChange, onRemove }: {
  item: DraftItem; jobs: JobOption[]; projectId: string | null; disabled: boolean; onChange: (update: Partial<DraftItem>) => void; onRemove: () => void;
}) {
  const { shop, buy } = item.pickup ? { shop: 0, buy: 0 } : splitLine(item.qty, item.inShop);
  const ends = item.pickup ? pickupEnds(item.pickup, projectId) : null;
  const known = STORES.some((s) => s.name === item.store);
  return (
    <li className="flex min-w-0 flex-col">
      <div className="relative">
        <MaterialPicture kind={item.kind} src={item.photoPreview ?? item.thumbUrl} name={item.name} className="aspect-square w-full" />
        <button type="button" aria-label={`Remove ${item.name}`} disabled={disabled} onClick={onRemove} className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-neutral-600 hover:text-black"><X className="h-5 w-5" /></button>
      </div>
      <p className="mt-2 font-semibold leading-snug">{item.name}</p>
      {(item.detail || item.note) && <p className="text-sm leading-snug text-muted-foreground">{[item.detail, item.note].filter(Boolean).join(". ")}</p>}
      <div className="mt-auto pt-2">
        <div className="flex items-center justify-between rounded-lg border">
          <button type="button" className="flex h-11 w-11 items-center justify-center disabled:opacity-30" disabled={disabled || item.qty <= 1} aria-label={`Fewer ${item.name}`} onClick={() => onChange({ qty: item.qty - 1 })}><Minus className="h-4 w-4" /></button>
          <span className="min-w-0 text-center text-lg font-semibold leading-none tabular-nums">{item.qty}{item.unit !== "each" && <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{item.unit}</span>}</span>
          <button type="button" className="flex h-11 w-11 items-center justify-center disabled:opacity-30" disabled={disabled} aria-label={`More ${item.name}`} onClick={() => onChange({ qty: item.qty + 1 })}><Plus className="h-4 w-4" /></button>
        </div>
        {ends && (
          <>
            <select aria-label={`Where ${item.name} is now`} value={ends.from ?? ""} disabled={disabled} onChange={(e) => onChange({ pickup: { from: e.target.value || null, to: item.pickup!.to } })} className="h-11 w-full min-w-0 truncate bg-background text-sm font-medium">
              <option value="">Pick up at which job?</option>
              {jobs.map((j) => <option key={j.id} value={j.id}>From {j.name}</option>)}
            </select>
            <select aria-label={`Where ${item.name} goes`} value={ends.to ?? ""} disabled={disabled} onChange={(e) => onChange({ pickup: { from: item.pickup!.from ?? projectId, to: e.target.value || null } })} className="h-11 w-full min-w-0 truncate bg-background text-sm text-muted-foreground">
              <option value="">To the shop</option>
              {jobs.filter((j) => !j.finished && j.id !== ends.from).map((j) => <option key={j.id} value={j.id}>To {j.name}</option>)}
            </select>
          </>
        )}
        {shop > 0 && <p className="flex min-h-11 items-center text-sm font-medium text-emerald-700 dark:text-emerald-400">{buy > 0 ? `${shop} in the shop, buy ${buy}` : "In the shop"}</p>}
        {buy > 0 && (
          <select aria-label={`Store for ${item.name}`} value={item.store ?? ""} disabled={disabled} onChange={(e) => onChange({ store: e.target.value || null })} className="h-11 w-full min-w-0 truncate bg-background text-sm text-muted-foreground">
            <option value="">Rick picks the store</option>
            {item.store && !known && <option value={item.store}>{item.store}</option>}
            {STORES.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
          </select>
        )}
      </div>
    </li>
  );
}
