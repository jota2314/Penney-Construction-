"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, ExternalLink, Maximize2 } from "lucide-react";
import type { PortalData, PortalDecision, SelectionOption } from "@/lib/portal/types";
import { answeredCount, bySection, isAnswered, pickedVariant } from "@/lib/precon/picks";

// Pre-construction choices. A client is welcomed with their own house, answers
// one question per screen, looks everything over, then sends it. We price the
// job from the answers, so no dollar amounts appear, only how options compare.

const visible = (picks: PortalDecision[]) => picks.filter((p) => p.client_visible !== false);
const ordered = (picks: PortalDecision[]) => bySection(picks).flatMap((s) => s.rows);
const fmtSent = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "America/New_York" });
const answerText = (p: PortalDecision) =>
  p.status === "selected" ? p.selected_value || "Chosen" : p.help_requested_at ? "We'll recommend one" : "Not answered yet";
const chosenOption = (p: PortalDecision) => p.options.find((o) => o.id === p.selected_option_id);

function LevelMark({ level }: { level: number }) {
  return (
    <span className="text-[14px] font-semibold tracking-[.06em]" role="img" aria-label={`Cost level ${level} of 3`}>
      {[1, 2, 3].map((n) => <span key={n} aria-hidden className={n <= level ? "" : "opacity-20"}>$</span>)}
    </span>
  );
}

function Mark({ className = "" }: { className?: string }) {
  return (
    <span className={`flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent)] text-white ${className}`}>
      <Check className="h-4 w-4" strokeWidth={3} aria-hidden />
    </span>
  );
}

// ─────────────────────────────── Welcome
/** The first screen of a job that isn't under contract yet: their house and a hello. */
export function Welcome({ data, onOpen }: { data: PortalData; onOpen: (id?: string) => void }) {
  const { picks, picks_submitted_at: sent, design_cover: cover } = data;
  const done = answeredCount(picks);
  const place = data.project.address.split(",")[0].trim() || data.project.name;
  const name = data.client_name?.trim() ?? "";
  const hello = /&|\band\b/i.test(name) ? name : name.split(/\s+/)[0];
  const sections = bySection(picks);
  const step = sent ? 1 : 0;
  const steps = [
    ["You choose", "How the house runs, and what goes in it."],
    ["We price it", "Built from your answers and your drawings."],
    ["You read the proposal", "Every part of the job in writing."],
    ["We build it", "The schedule, photos and documents live here."],
  ];
  return (
    <>
      <section className="grid lg:min-h-[86svh] lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="relative h-[42svh] min-h-[260px] bg-[var(--line)] lg:order-2 lg:h-auto">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={cover?.image_url ?? "/precon-options/welcome.jpg"} alt={cover ? `Architect's rendering of ${place}` : "A New England home at dusk"} className="absolute inset-0 h-full w-full object-cover" />
        </div>
        <div className="flex flex-col justify-between gap-8 bg-white px-6 pb-9 pt-6 sm:px-10 lg:px-14 lg:pb-14 lg:pt-10">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-email.jpg" alt="Penney Construction" className="hidden h-24 w-auto self-start lg:block" />
          <div>
            <h1 className="max-w-[11ch] text-[clamp(38px,5.2vw,72px)] font-medium leading-[1.02] tracking-[-0.035em]">Welcome to Penney Construction</h1>
            <p className="mt-5 max-w-[42ch] text-[17px] leading-relaxed text-[var(--muted)] lg:text-[19px]">
              {hello ? `${hello}, this` : "This"} is where we plan {place} together.{" "}
              {picks.length === 0 ? "Your choices will be here soon."
                : sent ? `We have your answers from ${fmtSent(sent)}, and we're pricing the job from them.`
                  : "Tell us how the house should run and what should go in it, and we'll price it from your answers."}
            </p>
            {picks.length > 0 && (
              <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3">
                <button onClick={() => onOpen()} className="btn btn-primary min-h-[56px] px-8 text-[17px]">{sent ? "See your answers" : done === 0 ? "Let's start" : "Keep going"}</button>
                {!sent && <span className="text-[15px] text-[var(--muted)]">{done === 0 ? `${picks.length} questions. Stop anytime, your answers save.` : `${done} of ${picks.length} answered`}</span>}
              </div>
            )}
          </div>
          <span className="hidden lg:block" />
        </div>
      </section>

      <section className="bg-[var(--ink)] text-white">
        <div className="mx-auto max-w-6xl px-6 py-12 sm:px-10 lg:py-16">
          <h2 className="text-[26px] font-medium tracking-[-0.02em] lg:text-[34px]">How we work together</h2>
          <ol className="mt-7 grid gap-6 sm:grid-cols-2 lg:grid-cols-4 lg:gap-8">
            {steps.map(([title, body], i) => (
              <li key={title} aria-current={i === step ? "step" : undefined} className={`border-t-2 pt-4 ${i === step ? "border-[#FF6200]" : "border-white/25"}`}>
                <p className="text-[18px] font-semibold">{i + 1}. {title}</p>
                <p className="mt-1 text-[15px] leading-relaxed text-white/75">{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {picks.length > 0 && (
        <section className="mx-auto max-w-6xl px-6 py-12 sm:px-10 lg:py-16">
          <h2 className="text-[26px] font-medium tracking-[-0.02em] lg:text-[34px]">What we&apos;ll go through</h2>
          <ul className="mt-6 grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3 lg:gap-y-8">
            {sections.map((s) => {
              const n = answeredCount(s.rows);
              const img = s.rows.flatMap((p) => [chosenOption(p), ...p.options]).find((o) => o?.image_url)?.image_url;
              return (
                <li key={s.name} className="border-b border-[var(--line)] sm:border-0">
                  <button onClick={() => onOpen((s.rows.find((p) => !isAnswered(p)) ?? s.rows[0]).id)} className="flex w-full items-center gap-4 py-4 text-left sm:block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {img && <img src={img} alt="" loading="lazy" className="h-20 w-28 shrink-0 rounded-[4px] object-cover sm:aspect-[3/2] sm:h-auto sm:w-full" />}
                    <span className="block sm:mt-3">
                      <span className="flex items-center gap-2 text-[19px] font-semibold">{s.name}{n === s.rows.length && <Mark className="h-5 w-5" />}</span>
                      <span className="mt-0.5 block text-[15px] leading-snug text-[var(--muted)]">{s.rows.slice(0, 3).map((p) => p.category.replace(/\?$/, "")).join(", ")}{s.rows.length > 3 ? ` and ${s.rows.length - 3} more` : ""}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}

// ─────────────────────────────── The choices
interface PicksProps {
  picks: PortalDecision[];
  submittedAt: string | null;
  /** Absent in the staff preview: everything is read only. */
  token?: string;
  preview: boolean;
  mailto: string;
  /** The question open on screen: an id, "next" for the first open one, or null for the review. */
  open: string | null;
  onOpen: (id: string | null) => void;
  onReload?: () => void;
}
type Post = (body: Record<string, unknown>, key: string, optimistic?: { id: string; patch: Partial<PortalDecision> }) => Promise<boolean>;

export function PreconPicks({ picks, submittedAt, token, preview, mailto, open, onOpen, onReload }: PicksProps) {
  // A tap shows right away; the reload that follows confirms it.
  const [local, setLocal] = useState<Record<string, Partial<PortalDecision>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const rows = useMemo(() => ordered(picks.map((p) => ({ ...p, ...local[p.id] }))), [picks, local]);
  const sections = useMemo(() => bySection(rows), [rows]);
  if (rows.length === 0) return null;

  const post: Post = async (body, key, optimistic) => {
    if (!token || busy) return false;
    setBusy(key);
    setError(null);
    if (optimistic) setLocal((l) => ({ ...l, [optimistic.id]: { ...l[optimistic.id], ...optimistic.patch } }));
    let message: string | null = null;
    try {
      const res = await fetch("/api/portal/picks", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, ...body }),
      });
      const d = await res.json();
      if (!d.success) message = d.error || "That didn't save. Try again.";
    } catch {
      message = "That didn't save. Check your connection and try again.";
    }
    setBusy(null);
    if (message) {
      setError(message);
      if (optimistic) setLocal((l) => { const next = { ...l }; delete next[optimistic.id]; return next; });
    }
    onReload?.();
    return !message;
  };

  const done = answeredCount(rows);
  const left = rows.length - done;
  const drafts = rows.length - visible(rows).length;
  const current = submittedAt || !open ? undefined : rows.find((p) => p.id === open) ?? rows.find((p) => !isAnswered(p)) ?? rows[0];

  return (
    <>
      <div className="pb-2 pt-3">
        {preview && drafts > 0 && <p className="mb-3"><span className="inline-block rounded-[4px] bg-[#7A2E12] px-2 py-0.5 text-[12px] font-semibold text-white">{drafts} draft, not visible to client</span></p>}
        <h2 className="text-[34px] font-medium leading-[1.08] tracking-[-0.03em]">{submittedAt ? "We have your answers" : left === 0 ? "Look it over" : "Your choices"}</h2>
        <p className="mt-2 max-w-[56ch] text-[16px] leading-relaxed text-[var(--muted)]">
          {submittedAt ? <>Sent {fmtSent(submittedAt)}. We&apos;re pricing your project from these. To change one, <a href={mailto} className="font-semibold text-[var(--ink)] underline underline-offset-4">email us</a> and we&apos;ll open them back up.</>
            : left === 0 ? "This is everything we'll price. Change anything you like, then send it to us."
              : `${done} of ${rows.length} answered. Your answers save as you go.`}
        </p>
        {!submittedAt && left > 0 && <button onClick={() => onOpen("next")} className="btn btn-primary mt-5 min-h-[52px] px-7">{done === 0 ? "Let's start" : "Keep going"}</button>}
      </div>

      {sections.map((s) => (
        <section key={s.name}>
          <h3 className="border-b border-[var(--ink)] pb-2 text-[20px] font-semibold tracking-[-0.01em]">{s.name}</h3>
          <ReviewRows rows={s.rows} onOpen={submittedAt ? undefined : onOpen} />
        </section>
      ))}

      {!submittedAt && left === 0 && (
        <section className="bg-[var(--ink)] p-6 text-white sm:p-8">
          <p className="text-[24px] font-medium tracking-[-0.02em]">{confirming ? "Send these to Penney Construction?" : "That's everything"}</p>
          <p className="mt-1.5 text-[16px] leading-relaxed text-white/75">We start pricing once you send them. You can still change your mind by emailing us.</p>
          <div className="mt-5 flex flex-wrap gap-3">
            {confirming ? (
              <>
                <button disabled={!token || !!busy} onClick={async () => { if (await post({ action: "submit" }, "submit")) window.scrollTo({ top: 0 }); setConfirming(false); }}
                  className="btn min-h-[52px] bg-white px-7 text-[var(--ink)] disabled:opacity-50">{busy === "submit" ? "Sending…" : "Yes, send them"}</button>
                <button onClick={() => setConfirming(false)} className="btn min-h-[52px] px-5 text-white">Not yet</button>
              </>
            ) : <button disabled={!token} onClick={() => setConfirming(true)} className="btn min-h-[52px] bg-white px-7 text-[var(--ink)] disabled:opacity-50">Send my answers</button>}
          </div>
        </section>
      )}

      {current && <Question key={current.id} pick={current} rows={rows} sections={sections} enabled={!!token} busy={busy} post={post} onOpen={onOpen} />}
      {error && (
        <div role="alert" className="fixed inset-x-4 bottom-24 z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-[6px] bg-[#7A2E12] p-3 text-[15px] font-semibold text-white">
          {error}
          <button onClick={() => setError(null)} className="min-h-[44px] shrink-0 px-2 underline">OK</button>
        </div>
      )}
    </>
  );
}

/** What they chose, as pictures. Answers without one, and open questions, follow as lines. */
function ReviewRows({ rows, onOpen }: { rows: PortalDecision[]; onOpen?: (id: string) => void }) {
  const tiles = rows.filter((p) => p.status === "selected" && chosenOption(p)?.image_url);
  const lines = rows.filter((p) => !tiles.includes(p));
  const words = (p: PortalDecision) => (
    <>
      <span className="block text-[14px] text-[var(--muted)]">{p.category}</span>
      <span className={`block whitespace-pre-line text-[17px] leading-snug ${isAnswered(p) ? "font-semibold" : "text-[var(--muted)]"}`}>{answerText(p)}</span>
      {p.client_note && <span className="mt-0.5 block whitespace-pre-line text-[14px] text-[var(--muted)]">{p.client_note}</span>}
    </>
  );
  const action = "shrink-0 text-[14px] font-semibold underline underline-offset-4";
  return (
    <>
      {tiles.length > 0 && (
        <ul className="grid grid-cols-2 gap-x-4 gap-y-6 pt-5 lg:grid-cols-3 lg:gap-x-6">
          {tiles.map((p) => {
            const body = (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={chosenOption(p)!.image_url} alt="" loading="lazy" className="aspect-[3/2] w-full object-cover" />
                <span className="mt-2.5 block">{words(p)}</span>
                {onOpen && <span className={`mt-1 inline-block ${action}`}>Change</span>}
              </>
            );
            return <li key={p.id}>{onOpen ? <button onClick={() => onOpen(p.id)} className="block w-full text-left">{body}</button> : body}</li>;
          })}
        </ul>
      )}
      {lines.length > 0 && (
        <ul className={`divide-y divide-[var(--line)] ${tiles.length > 0 ? "mt-4 border-t border-[var(--line)]" : ""}`}>
          {lines.map((p) => (
            <li key={p.id}>
              {onOpen ? (
                <button onClick={() => onOpen(p.id)} className="flex min-h-[64px] w-full items-center justify-between gap-4 py-3 text-left">
                  <span className="min-w-0">{words(p)}</span><span className={action}>{isAnswered(p) ? "Change" : "Answer"}</span>
                </button>
              ) : <div className="py-3">{words(p)}</div>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// ─────────────────────────────── One question, full screen
function Question({ pick: p, rows, sections, enabled, busy, post, onOpen }: {
  pick: PortalDecision; rows: PortalDecision[]; sections: { name: string; rows: PortalDecision[] }[];
  enabled: boolean; busy: string | null; post: Post; onOpen: (id: string | null) => void;
}) {
  const [writing, setWriting] = useState<"own" | "note" | null>(null);
  const [draft, setDraft] = useState("");
  const [zoom, setZoom] = useState<SelectionOption | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const closeZoom = useCallback(() => setZoom(null), []);

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, []);

  const i = rows.findIndex((r) => r.id === p.id);
  const next = rows[i + 1];
  const own = p.status === "selected" && !p.selected_option_id;
  const help = p.status !== "selected" && !!p.help_requested_at;
  const answered = isAnswered(p);
  const off = !enabled || !!busy;
  const pictures = p.options.some((o) => o.image_url);
  // Every option on one screen: as many across as there are, up to four.
  const across = p.options.length === 2 ? "lg:grid-cols-2" : p.options.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3";
  const levels = p.options.some((o) => o.level);
  const cleared = { status: "pending" as const, selected_option_id: null, selected_value: null };
  const textLink = "min-h-[44px] text-left text-[15px] font-semibold underline decoration-[var(--line)] decoration-2 underline-offset-[6px] hover:decoration-[var(--ink)] disabled:opacity-50";

  const choose = (o: SelectionOption, variant?: string) => post({ id: p.id, action: "pick", optionId: o.id, variant }, `${p.id}:${o.id}`,
    { id: p.id, patch: { status: "selected", selected_option_id: o.id, selected_value: variant ? `${o.label}, ${variant}` : o.label, help_requested_at: null } });
  function write(kind: "own" | "note") {
    setDraft(kind === "note" ? p.client_note ?? "" : own ? p.selected_value ?? "" : "");
    setWriting(kind);
  }
  async function saveText() {
    const value = draft.trim();
    const patch: Partial<PortalDecision> = writing === "note"
      ? { client_note: value || null }
      : { status: "selected", selected_option_id: null, selected_value: value, help_requested_at: null };
    if (await post({ id: p.id, action: writing, value }, `${p.id}:text`, { id: p.id, patch })) setWriting(null);
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={p.category} className="fixed inset-0 z-40 flex flex-col bg-white text-[var(--ink)]">
        <header className="shrink-0 overflow-y-hidden px-5 [scrollbar-gutter:stable] pt-2 sm:px-8 lg:px-12 lg:pt-5">
          <div className="mx-auto max-w-[1320px]">
          <div className="flex items-center justify-between gap-4">
            <p className="text-[15px] font-semibold">{p.section}</p>
            <button onClick={() => onOpen(null)} className="min-h-[44px] text-[15px] font-semibold text-[var(--muted)] hover:text-[var(--ink)]">Save and close</button>
          </div>
          {/* One bar per part of the house, filled as its questions are answered. */}
          <div className="flex gap-1.5" role="img" aria-label={`${answeredCount(rows)} of ${rows.length} answered`}>
            {sections.map((s) => (
              <span key={s.name} className="h-[3px] overflow-hidden bg-[var(--line)]" style={{ flexGrow: s.rows.length, flexBasis: 0 }}>
                <span className="block h-full bg-[var(--accent)] transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${(answeredCount(s.rows) / s.rows.length) * 100}%` }} />
              </span>
            ))}
          </div>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] px-5 pb-8 pt-6 sm:px-8 lg:px-12 lg:pt-10">
          <div className="mx-auto max-w-[1320px]">
          <h2 ref={titleRef} tabIndex={-1} className="text-[32px] font-medium leading-[1.05] tracking-[-0.03em] outline-none lg:text-[52px]">{p.category}</h2>
          {(p.description || levels) && (
            <p className="mt-2.5 max-w-[68ch] text-[16px] leading-relaxed text-[var(--muted)] lg:mt-3 lg:text-[18px]">
              {p.description}{levels && <> <span className="font-semibold text-[var(--ink)]">$ to $$$</span> compares these options with each other.</>}
            </p>
          )}

          <div role="radiogroup" aria-label={p.category} className={`mt-6 grid gap-3 lg:mt-9 lg:gap-6 ${pictures ? `sm:grid-cols-2 sm:gap-5 ${across}` : across}`}>
            {p.options.map((o) => {
              const on = p.status === "selected" && p.selected_option_id === o.id;
              const variant = on ? pickedVariant(o, p.selected_value) : null;
              return (
                <div key={o.id} className="group relative flex flex-col overflow-hidden rounded-[6px] bg-[var(--paper)]">
                  {/* The frame lies over the picture, so choosing one never moves it. */}
                  <span aria-hidden className={`pointer-events-none absolute inset-0 z-10 rounded-[6px] border-[3px] transition-colors duration-200 motion-reduce:transition-none ${on ? "border-[var(--accent)]" : "border-transparent group-hover:border-[var(--ink)]"}`} />
                  <button role="radio" aria-checked={on} aria-disabled={off} onClick={() => !on && !off && choose(o)}
                    className={`w-full flex-1 text-left ${pictures ? "flex sm:flex-col" : "flex items-start gap-4 p-5 lg:p-7"}`}>
                    {o.image_url && (
                      <span className="relative block w-[42%] shrink-0 sm:aspect-[4/3] sm:w-full">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={o.image_url} alt="" className="absolute inset-0 h-full w-full object-cover" />
                      </span>
                    )}
                    <span className={`block min-w-0 flex-1 ${pictures ? "p-4 lg:p-5" : ""}`}>
                      <span className={`block text-[18px] font-semibold leading-snug tracking-[-0.01em] lg:text-[21px] ${on && pictures ? "pr-8 sm:pr-0" : ""}`}>{o.label}</span>
                      {o.description && <span className="mt-1 block text-[15px] leading-snug text-[var(--muted)] lg:text-[16px]">{o.description}</span>}
                      {o.level && <span className="mt-2.5 block"><LevelMark level={o.level} /></span>}
                    </span>
                    {!pictures && (on ? <Mark className="shrink-0" /> : <span aria-hidden className="h-7 w-7 shrink-0 rounded-full border-2 border-[#AEB6B9]" />)}
                  </button>
                  {pictures && on && <Mark className="pointer-events-none absolute right-3 top-3" />}
                  {o.image_url && (
                    <button onClick={() => setZoom(o)} aria-label={`See ${o.label} larger`} className="absolute left-1 top-1 flex h-11 w-11 items-center justify-center text-white">
                      <span className="flex h-8 w-8 items-center justify-center rounded-[4px] bg-black/50"><Maximize2 className="h-4 w-4" aria-hidden /></span>
                    </button>
                  )}
                  {on && o.variant && (
                    <div role="group" aria-label={o.variant.name} className="px-4 pb-3 lg:px-5">
                      <p aria-hidden className="text-[14px] text-[var(--muted)]">{o.variant.name}{o.variant.name === "Color" ? ", if you have one in mind" : ""}</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {o.variant.values.map((v) => (
                          <button key={v} aria-pressed={variant === v} disabled={off} onClick={() => choose(o, variant === v ? undefined : v)}
                            className={`min-h-[44px] rounded-[4px] px-3.5 text-[15px] font-semibold ${variant === v ? "bg-[var(--ink)] text-white" : "bg-white"}`}>{v}</button>
                        ))}
                      </div>
                    </div>
                  )}
                  {on && o.url && (
                    <a href={o.url} target="_blank" rel="noreferrer" className="flex min-h-[44px] items-center gap-1.5 px-4 pb-2 text-[15px] font-semibold text-[var(--muted)] hover:text-[var(--ink)] lg:px-5">
                      See it on the maker&apos;s site <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    </a>
                  )}
                </div>
              );
            })}
          </div>
          {(own || help) && !writing && (
            <div className="mt-4 flex items-center gap-4 rounded-[6px] bg-[var(--paper)] p-5 ring-[3px] ring-inset ring-[var(--accent)]">
              <Mark className="shrink-0" />
              <p className="min-w-0 flex-1 whitespace-pre-line text-[18px] font-semibold leading-snug">{own ? p.selected_value : "We'll recommend one and explain why"}</p>
              <button disabled={off} onClick={() => post({ id: p.id, action: "clear" }, `${p.id}:clear`, { id: p.id, patch: { ...cleared, help_requested_at: null } })} className={`shrink-0 ${textLink}`}>Undo</button>
            </div>
          )}

          {p.client_note && writing !== "note" && <p className="mt-4 whitespace-pre-line text-[16px]"><span className="text-[var(--muted)]">Your note: </span>{p.client_note}</p>}
          {writing ? (
            <div className="mt-5">
              <label className="block text-[16px] font-semibold">{writing === "own" ? "What would you like instead?" : "Your note"}
                <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} maxLength={600} autoFocus
                  placeholder={writing === "own" ? "Describe it, or paste a link" : ""}
                  className="mt-2 w-full resize-none rounded-[4px] border border-[#AEB6B9] bg-white p-3.5 text-[17px] font-normal" />
              </label>
              <div className="mt-2 flex gap-3">
                <button disabled={off || (writing === "own" && !draft.trim())} onClick={saveText} className="btn btn-primary disabled:opacity-50">{busy === `${p.id}:text` ? "Saving…" : "Save"}</button>
                <button onClick={() => setWriting(null)} className="btn">Cancel</button>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap gap-x-7">
              {!help && <button disabled={off} className={textLink} onClick={() => post({ id: p.id, action: "help" }, `${p.id}:help`, { id: p.id, patch: { ...cleared, help_requested_at: new Date().toISOString() } })}>Not sure, recommend one</button>}
              <button disabled={off} className={textLink} onClick={() => write("own")}>Something else</button>
              <button disabled={off} className={textLink} onClick={() => write("note")}>{p.client_note ? "Edit note" : "Add a note"}</button>
            </div>
          )}
          {pictures && <p className="mt-3 text-[14px] text-[var(--muted)]">Pictures show the look.</p>}
          </div>
        </div>

        <footer className="shrink-0 overflow-y-hidden [scrollbar-gutter:stable] border-t border-[var(--line)] px-5 py-3 sm:px-8 lg:px-12 lg:py-4">
          <div className="mx-auto flex max-w-[1320px] items-center justify-between gap-4">
          <button disabled={i === 0} onClick={() => onOpen(rows[i - 1].id)} className="btn gap-2 !px-0 disabled:invisible"><ArrowLeft className="h-4 w-4" aria-hidden />Back</button>
          <span className="text-[14px] tabular-nums text-[var(--muted)]">{i + 1} of {rows.length}</span>
          <button onClick={() => onOpen(next?.id ?? null)} className={`btn min-h-[52px] min-w-[136px] !px-7 ${answered ? "btn-primary" : "btn-ghost"}`}>{next ? (answered ? "Next" : "Skip for now") : "Look it over"}</button>
          </div>
        </footer>
      {zoom && <Zoom option={zoom} onClose={closeZoom} />}
    </div>
  );
}

function Zoom({ option, onClose }: { option: SelectionOption; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = overflow; opener?.focus?.(); };
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={option.label} className="fixed inset-0 z-50 flex flex-col bg-black text-white" onClick={onClose}>
      <div className="flex items-center justify-between px-4 py-3">
        <span className="text-[16px] font-bold">{option.label}</span>
        <button ref={closeRef} onClick={onClose} className="btn text-white">Close</button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center px-2 pb-8">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={option.image_url} alt={option.label} className="max-h-full max-w-full rounded-lg object-contain" />
      </div>
    </div>
  );
}
