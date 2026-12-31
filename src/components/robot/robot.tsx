"use client";

import { AlertTriangle, Check, Hand, Keyboard, Loader2, Mic, Paperclip, Send, Volume2, VolumeX, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { PenneyBot } from "./penney-bot";
import { RobotButton } from "./robot-button";
import { useKeyboardOpen } from "@/hooks/use-keyboard-inset";
import { useSpeechRecognition } from "@/hooks/use-speech-recognition";
import { useSpokenReply } from "@/hooks/use-spoken-reply";
import { aloud, asks } from "@/lib/robot/aloud";
import type { Added, Card, Seen } from "@/lib/robot/types";
import { cn } from "@/lib/utils";
import { addFile } from "./add-file";
import { tellPhone, type PhoneWork } from "./phone-link";
import { useRobot, type Item, type Reply } from "./use-robot";

/**
 * The assistant. Tap it and talk; tap things on the screen to show what you mean; stop talking and it goes to work.
 * Talk to it and it talks back, and when it asks something it listens for the answer. Type to it and it stays quiet.
 * Anything that sends, pays, deletes or reaches a client or sub comes back as a card to tap.
 */
const NAME = "Penney Assistant";
const PAUSE_MS = 1700;
const SILENT_MS = 9000;
const QUIET = "robot-quiet";
const EXAMPLES = ["What needs me today?", "What emails do I need to answer?", "Who is on what job tomorrow?"];
const OURS = { "data-robot": "" };
type Mark = { el: Element; rect: DOMRect; seen: Seen["marks"][number] };

const textOf = (el: Element) => ((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
/** The part a finger means: the row or card around a word, not the word alone and not the whole page. */
function partAt(x: number, y: number): Element | null {
  let el = document.elementsFromPoint(x, y).find((n) => !n.closest("[data-robot]") && n !== document.documentElement && n !== document.body) ?? null;
  for (let i = 0; el?.parentElement && i < 5; i++) {
    const r = el.getBoundingClientRect(), up = el.parentElement.getBoundingClientRect();
    if ((r.height >= 40 && r.width >= 120) || up.height > innerHeight * 0.4) break;
    el = el.parentElement;
  }
  return el;
}
function markOf(el: Element): Mark {
  const text = textOf(el);
  const links = [el.closest("a[href]"), ...el.querySelectorAll("a[href]")].map((a) => a?.getAttribute("href") ?? "").filter((h) => /^\/(?!\/)/.test(h));
  return { el, rect: el.getBoundingClientRect(), seen: { name: (text || el.getAttribute("aria-label") || "this part").slice(0, 60), text: text.slice(0, 1500), links: [...new Set(links)].slice(0, 8).map((h) => h.slice(0, 300)) } };
}
/** Links: the app's own screens, and a file's https address when it was asked for. */
function withLinks(text: string): ReactNode[] {
  return text.replace(/\*\*/g, "").split(/(\[[^\]]+\]\((?:\/(?!\/)|https:\/\/)[^)\s]*\))/g).map((part, i) => {
    const m = part.match(/^\[([^\]]+)\]\(([^)\s]*)\)$/);
    if (!m) return part;
    // A job address that is not a real one would open an error page.
    if (/^\/projects\/(?![0-9a-f]{8}-[0-9a-f-]{27}(?:[/?]|$))/i.test(m[2])) return m[1];
    const look = "font-medium text-primary underline underline-offset-4";
    return m[2].startsWith("/") && !m[2].startsWith("/api/") ? <Link key={i} href={m[2]} className={look}>{m[1]}</Link> : <a key={i} href={m[2]} target="_blank" rel="noopener noreferrer" className={look}>{m[1]}</a>;
  });
}

function CardView({ card, answer, onAnswer }: { card: Card; answer?: boolean; onAnswer: (yes: boolean) => void }) {
  return (
    <section aria-label={card.title} className="overflow-hidden rounded-xl border border-primary/50 bg-card text-card-foreground shadow-sm">
      <h3 className="border-b px-4 py-3 text-base font-semibold">{card.title}</h3>
      <dl className="max-h-[38dvh] space-y-2.5 overflow-y-auto px-4 py-3">
        {card.rows.map((r, i) => (
          <div key={i}>
            <dt className="text-xs text-muted-foreground">{r.label}</dt>
            <dd className="whitespace-pre-wrap break-words text-[15px] leading-snug">{r.value}</dd>
          </div>
        ))}
      </dl>
      {card.warning && <p className="flex gap-2 border-t bg-primary/10 px-4 py-2.5 text-sm"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-primary" />{card.warning}</p>}
      {answer !== undefined ? (
        <p className="border-t px-4 py-3 text-sm font-medium text-muted-foreground">{answer ? "You said yes" : "Cancelled"}</p>
      ) : (
        <div className="grid grid-cols-2 gap-2 border-t p-3">
          <button type="button" onClick={() => onAnswer(false)} className="h-12 rounded-lg border text-[15px] font-medium hover:bg-muted">Cancel</button>
          <button type="button" onClick={() => onAnswer(true)} className="h-12 rounded-lg bg-primary text-[15px] font-semibold text-primary-foreground hover:bg-primary/90">{card.button}</button>
        </div>
      )}
    </section>
  );
}

function Line({ item, onAnswer }: { item: Item; onAnswer: (id: string, yes: boolean) => void }) {
  switch (item.kind) {
    case "you": return (
      <div className="ml-10 rounded-2xl rounded-br-md bg-muted px-4 py-2.5 text-[15px]">
        {item.text}
        {item.about.length > 0 && <p className="mt-1 text-xs text-muted-foreground">With: {item.about.join(", ")}</p>}
      </div>
    );
    case "robot": return <p className="whitespace-pre-line break-words text-[15px] leading-relaxed">{withLinks(item.text)}</p>;
    case "did": return <p className={cn("flex items-start gap-2 text-sm font-medium", item.ok ? "text-green-700 dark:text-green-400" : "text-destructive")}>{item.ok ? <Check className="mt-0.5 h-4 w-4 shrink-0" /> : <X className="mt-0.5 h-4 w-4 shrink-0" />}{item.text}</p>;
    case "error": return <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2.5 text-[15px] text-destructive">{item.text}</p>;
    case "cards": return <div className="space-y-3">{item.cards.map((c) => <CardView key={c.id} card={c} answer={item.answers[c.id]} onAnswer={(y) => onAnswer(c.id, y)} />)}</div>;
  }
}

/** besideChat: the page has its own chat on a wide screen, so the button shows only on smaller ones. */
export function Robot({ besideChat = false, fromPhone = null }: { besideChat?: boolean; /** What they asked Max for on the phone. */ fromPhone?: PhoneWork | null }) {
  const typing = useKeyboardOpen();
  const talk = useRobot();
  const { say, busy } = talk;
  const mic = useSpeechRecognition();
  const { startListening, stopListening, transcript, isSupported, isListening, sessionId } = mic;
  const { speak, hush, unlock } = useSpokenReply();
  const [quiet, setQuiet] = useState(() => { try { return localStorage.getItem(QUIET) === "1"; } catch { return false; } });
  const quietNow = useRef(quiet);
  /** The last thing they said was spoken, so the answer is too. */
  const spoke = useRef(false);
  /** Counts up whenever they do something, so an old answer never talks over them or opens the microphone. */
  const turn = useRef(0);
  const heard = useRef(0);
  /** off: only the button. listen: the page stays in view, it hears and you point. open: the talk. */
  const [mode, setMode] = useState<"off" | "listen" | "open">("off");
  const [marks, setMarks] = useState<Mark[]>([]);
  const [files, setFiles] = useState<Added[]>([]);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState("");
  const [typed, setTyped] = useState("");
  const [touching, setTouching] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; els: Element[] } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const pick = useRef<HTMLInputElement>(null);

  const interrupt = useCallback(() => { turn.current++; hush(); }, [hush]);
  const listen = useCallback(() => {
    setMarks([]); setNote("");
    if (!isSupported) { setNote("This browser can't listen. Type it, or use the microphone on your keyboard."); setMode("open"); return; }
    setMode("listen");
    startListening();
  }, [isSupported, startListening]);
  /** iPhones only talk after a tap, so every tap that starts a talk opens that door too. */
  const tapToTalk = useCallback(() => { interrupt(); if (!quietNow.current) unlock(); listen(); }, [interrupt, listen, unlock]);
  const follow = useCallback(async (answer: Promise<Reply | null>) => {
    const mine = ++turn.current;
    const reply = await answer;
    if (!reply || !spoke.current || mine !== turn.current) return;
    const words = [reply.text && aloud(reply.text), reply.end === "ask" ? "Check it and tap the button." : reply.end === "error" ? "That didn't work. Look at your screen." : ""].filter(Boolean).join(" ");
    if (words && !quietNow.current) await speak(words);
    if (mine === turn.current && reply.end === "done" && asks(reply.text)) listen();
  }, [listen, speak]);

  const go = useCallback((text: string, byVoice = false) => {
    const said = text.replace(/\s+/g, " ").trim().slice(0, 4000);
    if (said.length < 2 || busy || adding) return;
    stopListening(); hush();
    spoke.current = byVoice;
    const answer = say(said, { page: (location.pathname + location.search).slice(0, 500), title: document.title.slice(0, 200), marks: marks.map((m) => m.seen) }, files, byVoice);
    void follow(answer);
    setMarks([]); setFiles([]); setTyped(""); setNote(""); setMode("open");
    return answer;
  }, [adding, busy, files, follow, hush, marks, say, stopListening]);

  // Work from the phone waits its turn: never on top of a job that is running or a card that needs a tap.
  const phoneDone = useRef("");
  useEffect(() => {
    if (!fromPhone || busy || adding || talk.waiting || phoneDone.current === fromPhone.id) return;
    phoneDone.current = fromPhone.id;
    void go(fromPhone.words)?.then((r) => tellPhone(fromPhone.id, !r || r.end === "error" ? "The robot on their screen could not finish it. The screen says why." : r.end === "ask" ? "The robot has it ready. There is a card on their screen to check and tap." : `The robot on their screen is done. It said: ${aloud(r.text)}`));
  }, [adding, busy, fromPhone, go, talk.waiting]);

  const toTyping = useCallback((why = "") => { stopListening(); setTyped(transcript); setNote(why); setMode("open"); }, [stopListening, transcript]);
  const close = useCallback(() => { interrupt(); stopListening(); setMarks([]); setMode("off"); }, [interrupt, stopListening]);

  // A quiet moment with no finger down: the microphone closes. Every new word starts that over.
  useEffect(() => {
    if (mode !== "listen" || touching) return;
    const t = window.setTimeout(stopListening, transcript ? PAUSE_MS : marks.length ? SILENT_MS * 2 : SILENT_MS);
    return () => window.clearTimeout(t);
  }, [marks.length, mode, stopListening, touching, transcript]);
  // It goes only once the microphone is really closed: the phone fixes names and hands over the last words at the very end.
  useEffect(() => {
    if (mode !== "listen" || !sessionId || heard.current === sessionId || (isListening && !mic.error)) return;
    heard.current = sessionId;
    if (mic.error || busy || adding) toTyping(mic.error ?? "");
    else if (transcript.trim().length < 2) toTyping("I didn't hear anything. Tap the microphone to try again, or type it.");
    else go(transcript, true);
  }, [adding, busy, go, isListening, mic.error, mode, sessionId, toTyping, transcript]);

  const has = talk.items.length > 0;
  const last = talk.items[talk.items.length - 1];
  const question = last?.kind === "robot" && asks(last.text) ? last.text.replace(/\[([^\]]+)\]\([^)\s]*\)/g, "$1") : "";
  const toggleQuiet = () => {
    const now = !quiet;
    setQuiet(now); quietNow.current = now;
    if (now) hush();
    try { localStorage.setItem(QUIET, now ? "1" : "0"); } catch { /* private mode */ }
  };
  // The button and other parts of the app open it with this event.
  useEffect(() => {
    const wake = (e: Event) => {
      const d = (e as CustomEvent).detail as { emailId?: string; subject?: string; message?: string } | undefined;
      const ask = d?.emailId ? `Read this email and help me act on it: ${d.subject ?? ""} (email_id ${d.emailId})` : d?.message;
      if (ask) go(ask); else if (busy || talk.waiting) setMode("open"); else tapToTalk();
    };
    window.addEventListener("open-ai-chat", wake);
    return () => window.removeEventListener("open-ai-chat", wake);
  }, [busy, go, talk.waiting, tapToTalk]);
  useEffect(() => {
    if (mode === "off") return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [close, mode]);
  useEffect(() => { if (mode === "open") end.current?.scrollIntoView({ block: "end" }); }, [mode, talk.items, talk.status]);

  function touch(x: number, y: number) {
    const el = partAt(x, y), d = drag.current;
    if (el && d && !d.els.includes(el) && d.els.length < 6) d.els.push(el);
  }
  function lift(keep: boolean) {
    const els = drag.current?.els ?? [];
    drag.current = null;
    setTouching(false);
    if (!keep) return;
    setMarks((now) => {
      const fresh = els.filter((el) => !now.some((m) => m.el === el));
      // Tapping a marked part again takes the mark off.
      return fresh.length || els.length !== 1 ? [...now, ...fresh.map(markOf)].slice(0, 12) : now.filter((m) => m.el !== els[0]);
    });
  }
  async function add(list: FileList | null) {
    if (!list?.length) return;
    setAdding(true); setNote("");
    try {
      for (const f of Array.from(list).slice(0, 5 - files.length)) { const a = await addFile(f); setFiles((l) => [...l, a]); }
    } catch (e) { setNote(e instanceof Error ? e.message : "The file could not be added."); }
    finally { setAdding(false); if (pick.current) pick.current.value = ""; }
  }

  if (mode === "off") return typing ? null : <RobotButton name={NAME} busy={busy} waiting={!!talk.waiting} className={besideChat ? "lg:hidden" : undefined} />;

  if (mode === "listen") return (
    <div {...OURS}>
      <div className="fixed inset-0 z-[90] cursor-crosshair touch-none select-none"
        onPointerDown={(e) => {
          if (!e.isPrimary || drag.current) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, els: [] };
          setTouching(true); touch(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => { const d = drag.current; if (d?.id === e.pointerId && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) touch(e.clientX, e.clientY); }}
        onPointerUp={() => lift(true)} onPointerCancel={() => lift(false)} />
      {marks.map((m, i) => (
        <div key={i} className="pointer-events-none fixed z-[91] rounded-lg border-2 border-primary bg-primary/15" style={{ left: m.rect.left - 4, top: m.rect.top - 4, width: m.rect.width + 8, height: m.rect.height + 8 }} />
      ))}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[94] flex justify-center p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div role="dialog" aria-label={`${NAME} is listening`} className="pointer-events-auto w-full max-w-xl rounded-2xl border bg-background p-4 text-foreground shadow-2xl">
          <div className="flex items-start gap-3">
            <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full bg-amber-600 text-white">
              <span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-amber-500/40 motion-reduce:animate-none" />
              <Mic className="relative h-5 w-5" />
            </span>
            <p className="min-h-11 min-w-0 flex-1 content-center text-base leading-snug" aria-live="polite">{transcript ? transcript.slice(-400) : <span className="text-muted-foreground">{question || "I'm listening. Tell me what you need."}</span>}</p>
            <button type="button" onClick={close} aria-label="Close" className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-muted"><X className="h-5 w-5" /></button>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground"><Hand className="h-4 w-4 shrink-0" />{marks.length ? `${marks.length} marked` : "Tap anything to show me"}</p>
            <div className="flex shrink-0 gap-2">
              <button type="button" onClick={() => toTyping()} className="flex h-11 items-center gap-2 rounded-lg border px-3.5 text-sm font-medium hover:bg-muted"><Keyboard className="h-4 w-4" />Type</button>
              {transcript && <button type="button" onClick={stopListening} className="flex h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground"><Send className="h-4 w-4" />Go</button>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div {...OURS} role="dialog" aria-label={NAME} className={cn("fixed inset-x-0 bottom-0 z-[90] flex flex-col rounded-t-2xl border bg-background text-foreground shadow-2xl md:inset-x-auto md:bottom-6 md:right-6 md:max-h-[min(46rem,85dvh)] md:w-[27rem] md:rounded-2xl", talk.went && !talk.waiting ? "max-h-[46dvh]" : "max-h-[82dvh]")}>
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <PenneyBot className="h-10 w-10" />
        <h2 className="flex-1 whitespace-nowrap text-base font-semibold">{NAME}</h2>
        <button type="button" onClick={toggleQuiet} aria-pressed={quiet} aria-label={quiet ? "Read answers out loud" : "Stop reading answers out loud"} className="grid h-10 w-10 place-items-center rounded-full text-muted-foreground hover:bg-muted">{quiet ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}</button>
        {has && <button type="button" onClick={() => { interrupt(); talk.reset(); }} disabled={busy} className="h-10 rounded-lg px-2.5 text-sm font-medium text-muted-foreground hover:bg-muted disabled:opacity-40">New</button>}
        <button type="button" onClick={close} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-full hover:bg-muted"><X className="h-5 w-5" /></button>
      </header>
      <div className="min-h-24 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4" aria-live="polite">
        {talk.items.map((item, i) => <Line key={i} item={item} onAnswer={(id, yes) => { hush(); void follow(talk.answer(id, yes)); }} />)}
        {note && !busy && <p role="status" className="rounded-lg bg-primary/10 px-3 py-2.5 text-[15px]">{note}</p>}
        {!has && <div className="space-y-2">{EXAMPLES.map((x) => <button key={x} type="button" onClick={() => go(x)} className="block min-h-11 w-full rounded-lg border px-4 text-left text-[15px] hover:bg-muted">{x}</button>)}</div>}
        {busy && <p className="flex items-center gap-2.5 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{talk.status}</p>}
        <div ref={end} />
      </div>
      {files.length > 0 && (
        <div className="flex flex-wrap gap-2 border-t px-3 pt-3">
          {files.map((f) => <span key={f.path} className="flex max-w-full items-center gap-1 rounded-full bg-muted pl-3 text-sm"><span className="truncate">{f.name}</span><button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((l) => l.filter((x) => x !== f))} className="grid h-9 w-9 place-items-center"><X className="h-4 w-4" /></button></span>)}
        </div>
      )}
      <form onSubmit={(e) => { e.preventDefault(); go(typed || (files.length ? "I added this. What is it, and where does it go?" : "")); }} className="flex items-center gap-2 border-t p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:pb-3">
        <input ref={pick} type="file" multiple accept="image/*,application/pdf" className="hidden" onChange={(e) => void add(e.target.files)} />
        <button type="button" onClick={() => pick.current?.click()} disabled={busy || adding || files.length >= 5} aria-label="Add a photo or PDF" className="grid h-11 w-10 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted disabled:opacity-40">{adding ? <Loader2 className="h-5 w-5 animate-spin" /> : <Paperclip className="h-5 w-5" />}</button>
        <input value={typed} onChange={(e) => { interrupt(); setTyped(e.target.value); }} disabled={busy} maxLength={4000} placeholder={talk.waiting ? "Tap a button above, or say more" : "Tell me what you need"} aria-label="Tell the assistant what you need" className="h-11 min-w-0 flex-1 rounded-lg border bg-transparent px-3 text-base placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50" />
        {typed.trim() || files.length
          ? <button type="submit" disabled={busy || adding} aria-label="Send" className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground disabled:opacity-40"><Send className="h-5 w-5" /></button>
          : <button type="button" onClick={tapToTalk} disabled={busy} aria-label="Talk" className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground disabled:opacity-40"><Mic className="h-5 w-5" /></button>}
      </form>
    </div>
  );
}
