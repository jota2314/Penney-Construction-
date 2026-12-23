"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, HelpCircle, Maximize2, MessageSquare, Pencil } from "lucide-react";
import type { PortalDecision, SelectionOption } from "@/lib/portal/types";
import { answeredCount, bySection, isAnswered } from "@/lib/precon/picks";

// Pre-construction picks: the client goes room by room choosing from pictures,
// then sends everything at once. We price the job from what they chose, so no
// dollar amounts appear here, only how options compare ($ to $$$).

const GREEN = "#2F6B4F";
const anchor = (id: string) => `pick-${id}`;

function LevelMark({ level }: { level: number }) {
  return (
    <span className="text-[13px] font-extrabold tracking-[.04em]" aria-label={`Cost level ${level} of 3`}>
      {[1, 2, 3].map((n) => <span key={n} aria-hidden style={{ opacity: n <= level ? 1 : 0.22 }}>$</span>)}
    </span>
  );
}

function Progress({ done, total }: { done: number; total: number }) {
  return (
    <span className="block h-2 overflow-hidden rounded-full bg-[var(--line)]">
      <span className="block h-full rounded-full" style={{ width: `${total ? (done / total) * 100 : 0}%`, background: GREEN }} />
    </span>
  );
}

const fmtSent = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "America/New_York" });

const answerText = (p: PortalDecision) =>
  p.status === "selected" ? p.selected_value || "Chosen" : p.help_requested_at ? "Help me choose" : "Not chosen yet";

const visible = (picks: PortalDecision[]) => picks.filter((p) => p.client_visible !== false);

/** Home: the first thing a pre-construction client sees. */
export function PreconPicksHomeCard({ picks, submittedAt, onOpen }: { picks: PortalDecision[]; submittedAt: string | null; onOpen: () => void }) {
  const done = answeredCount(picks);
  const draft = visible(picks).length === 0;
  // One picture from each room before a second from any, so the strip shows a mix.
  const mixed = bySection(picks).flatMap((s) => s.rows.map((p, i) => ({ p, i }))).sort((a, b) => a.i - b.i).map((x) => x.p);
  const images = mixed.flatMap((p) => {
    const o = p.options.find((x) => x.id === p.selected_option_id) ?? p.options.find((x) => x.image_url);
    return o?.image_url ? [{ id: p.id, src: o.image_url, alt: `${p.category}: ${o.label}` }] : [];
  }).slice(0, 6);
  return (
    <button onClick={onOpen} className="card block w-full overflow-hidden text-left">
      {images.length >= 3 && (
        <span className="grid grid-cols-3 gap-0.5">
          {images.slice(0, images.length >= 6 ? 6 : 3).map((i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={i.id} src={i.src} alt={i.alt} className="aspect-[3/2] w-full object-cover" />
          ))}
        </span>
      )}
      <span className="block p-4">
        {draft && <span className="mb-2 inline-block rounded-md bg-[#7A2E12] px-2 py-0.5 text-[12px] font-bold text-white">Draft · not visible to client</span>}
        <span className="label block">Your selections</span>
        <span className="mt-1 block text-[21px] font-extrabold leading-tight">
          {submittedAt ? "We have your selections" : done === 0 ? "Pick your finishes" : "Keep choosing"}
        </span>
        <span className="mt-1 block text-[15px] leading-snug text-[var(--muted)]">
          {submittedAt ? `Sent ${fmtSent(submittedAt)}. We're using them to price your project.` : "Choose from pictures. We price your project from what you pick."}
        </span>
        {!submittedAt && (
          <>
            <span className="mt-3 block"><Progress done={done} total={picks.length} /></span>
            <span className="mt-1.5 block text-[14px] font-semibold">{done} of {picks.length} chosen</span>
          </>
        )}
        <span className={`btn mt-3 w-full ${submittedAt ? "btn-ghost" : "btn-primary"}`}>{submittedAt ? "See what you picked" : done === 0 ? "Start choosing" : "Continue"}</span>
      </span>
    </button>
  );
}

interface PicksProps {
  picks: PortalDecision[];
  submittedAt: string | null;
  /** Absent in the staff preview: everything is read only. */
  token?: string;
  preview: boolean;
  mailto: string;
  onReload?: () => void;
}

export function PreconPicks({ picks, submittedAt, token, preview, mailto, onReload }: PicksProps) {
  // A tap shows right away; the reload that follows confirms it.
  const [local, setLocal] = useState<Record<string, Partial<PortalDecision>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<SelectionOption | null>(null);
  const [confirming, setConfirming] = useState(false);

  const rows = useMemo(() => picks.map((p) => ({ ...p, ...local[p.id] })), [picks, local]);
  const sections = useMemo(() => bySection(rows), [rows]);
  if (rows.length === 0) return null;

  async function post(body: Record<string, unknown>, key: string, optimistic?: { id: string; patch: Partial<PortalDecision> }) {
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
      if (!d.success) message = d.error || "Could not save. Please try again.";
    } catch {
      message = "Could not save. Check your connection and try again.";
    }
    setBusy(null);
    if (message) {
      setError(message);
      if (optimistic) setLocal((l) => { const next = { ...l }; delete next[optimistic.id]; return next; });
    }
    onReload?.();
    return !message;
  }

  const done = answeredCount(rows);
  const next = sections.flatMap((s) => s.rows).find((p) => !isAnswered(p));
  const draftCount = rows.length - visible(rows).length;
  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  if (submittedAt) {
    return (
      <>
        <section className="card p-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#EEF5F0]" style={{ color: GREEN }}><Check className="h-5 w-5" strokeWidth={3} aria-hidden /></span>
            <div>
              <h2 className="text-[20px] font-extrabold leading-tight">We have your selections</h2>
              <p className="text-[14px] text-[var(--muted)]">Sent {fmtSent(submittedAt)}. We&apos;re pricing your project from these.</p>
            </div>
          </div>
        </section>
        <Summary sections={sections} />
        <p className="text-center text-[14px] text-[var(--muted)]">Want to change one? <a href={mailto} className="font-bold text-[var(--accent-dark)] underline">Email us</a> and we&apos;ll open them back up.</p>
      </>
    );
  }

  return (
    <>
      <section className="card p-4">
        {preview && draftCount > 0 && <p className="mb-2"><span className="inline-block rounded-md bg-[#7A2E12] px-2 py-0.5 text-[12px] font-bold text-white">{draftCount} draft · not visible to client</span></p>}
        <h2 className="text-[22px] font-extrabold leading-tight">Pick your finishes</h2>
        <p className="mt-1.5 text-[15px] leading-relaxed text-[var(--muted)]">
          Tap the one you like. Your choices save as you go, so you can stop and come back. When you&apos;re done, send them to us and we&apos;ll price your project from what you picked.
        </p>
        <div className="mt-3"><Progress done={done} total={rows.length} /></div>
        <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-4 text-[14px]">
          <span className="font-semibold">{done} of {rows.length} chosen</span>
          <span className="text-[var(--muted)]"><b className="text-[var(--ink)]">$ to $$$</b> compares cost within each choice</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {sections.map((s) => {
            const n = answeredCount(s.rows);
            const all = n === s.rows.length;
            return (
              <button key={s.name} onClick={() => scrollTo(anchor(s.name))}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[var(--line)] bg-white px-3.5 text-[14px] font-bold">
                {all && <Check className="h-4 w-4" strokeWidth={3} style={{ color: GREEN }} aria-hidden />}
                {s.name} <span className="font-semibold text-[var(--muted)]">{n}/{s.rows.length}</span>
              </button>
            );
          })}
        </div>
      </section>

      {sections.map((s) => (
        <section key={s.name} id={anchor(s.name)} className="scroll-mt-16 space-y-3">
          <h3 className="px-1 pt-2 text-[20px] font-extrabold">{s.name}</h3>
          {s.rows.map((p) => (
            <ChoiceCard key={p.id} pick={p} enabled={!!token} busy={busy} onZoom={setZoom} post={post} />
          ))}
        </section>
      ))}

      <p className="px-1 text-[13px] leading-relaxed text-[var(--muted)]">Pictures show the type, not the exact product. We settle brands and colors with you before anything is ordered.</p>

      {next ? (
        <button onClick={() => scrollTo(anchor(next.id))} className="card flex w-full items-center justify-between gap-3 p-4 text-left">
          <span>
            <span className="block text-[14px] text-[var(--muted)]">{rows.length - done} left to choose</span>
            <span className="block text-[17px] font-extrabold">Next: {next.category}</span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-[var(--accent-dark)]" strokeWidth={2.5} aria-hidden />
        </button>
      ) : (
        <>
          <h3 className="px-1 pt-2 text-[20px] font-extrabold">Look it over</h3>
          <Summary sections={sections} onEdit={(id) => scrollTo(anchor(id))} />
          <section className="card border-2 p-4" style={{ borderColor: GREEN }}>
            <p className="text-[18px] font-extrabold">{confirming ? "Send these to Penney Construction?" : "All chosen"}</p>
            <p className="mt-1 text-[15px] leading-snug text-[var(--muted)]">Once you send them, we start pricing. You can still change your mind by emailing us.</p>
            {confirming ? (
              <div className="mt-3 flex gap-2">
                <button disabled={!token || !!busy} onClick={async () => { if (await post({ action: "submit" }, "submit")) window.scrollTo({ top: 0 }); setConfirming(false); }}
                  className="btn btn-primary flex-1 disabled:opacity-50">{busy === "submit" ? "Sending…" : "Yes, send them"}</button>
                <button onClick={() => setConfirming(false)} className="btn btn-ghost">Not yet</button>
              </div>
            ) : (
              <button disabled={!token} onClick={() => setConfirming(true)} className="btn btn-primary mt-3 w-full disabled:opacity-50">Send my selections</button>
            )}
          </section>
        </>
      )}

      {error && (
        <div role="alert" className="fixed inset-x-4 bottom-4 z-40 mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl bg-[#7A2E12] p-3 text-[15px] font-semibold text-white">
          {error}
          <button onClick={() => setError(null)} className="min-h-[40px] shrink-0 px-2 font-bold underline">OK</button>
        </div>
      )}
      {zoom && <Zoom option={zoom} onClose={() => setZoom(null)} />}
    </>
  );
}

type Post = (body: Record<string, unknown>, key: string, optimistic?: { id: string; patch: Partial<PortalDecision> }) => Promise<boolean>;

function ChoiceCard({ pick: p, enabled, busy, onZoom, post }: {
  pick: PortalDecision; enabled: boolean; busy: string | null; onZoom: (o: SelectionOption) => void; post: Post;
}) {
  const [writing, setWriting] = useState<"own" | "note" | null>(null);
  const [draft, setDraft] = useState("");
  const own = p.status === "selected" && !p.selected_option_id;
  const help = p.status !== "selected" && !!p.help_requested_at;
  const off = !enabled || !!busy;
  const cleared = { status: "pending" as const, selected_option_id: null, selected_value: null };

  function open(kind: "own" | "note") {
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
    <article id={anchor(p.id)} className={`card scroll-mt-16 p-4 ${p.client_visible === false ? "border-dashed" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="text-[18px] font-extrabold leading-tight">{p.category}</h4>
          {p.description && <p className="mt-0.5 text-[14px] text-[var(--muted)]">{p.description}</p>}
        </div>
        {isAnswered(p) && <Check className="mt-0.5 h-5 w-5 shrink-0" strokeWidth={3} style={{ color: GREEN }} aria-label="Chosen" />}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2.5" role="radiogroup" aria-label={p.category}>
        {p.options.map((o) => {
          const on = p.status === "selected" && p.selected_option_id === o.id;
          return (
            <div key={o.id} className="relative">
              <button role="radio" aria-checked={on} disabled={off}
                onClick={() => !on && post({ id: p.id, action: "pick", optionId: o.id }, `${p.id}:${o.id}`,
                  { id: p.id, patch: { status: "selected", selected_option_id: o.id, selected_value: o.label, help_requested_at: null } })}
                className="flex h-full w-full flex-col overflow-hidden rounded-xl border bg-white text-left"
                style={{ borderColor: on ? GREEN : "var(--line)", boxShadow: on ? `0 0 0 2px ${GREEN}` : undefined }}>
                {o.image_url && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={o.image_url} alt={o.label} loading="lazy" className="aspect-[3/2] w-full bg-[var(--line)] object-cover" />
                )}
                <span className="flex flex-1 flex-col p-2.5">
                  <span className="text-[15px] font-bold leading-snug">{o.label}</span>
                  {o.description && <span className="mt-0.5 text-[13px] leading-snug text-[var(--muted)]">{o.description}</span>}
                  <span className="mt-auto flex min-h-[24px] items-end justify-between gap-2 pt-1.5">
                    {o.level ? <LevelMark level={o.level} /> : <span />}
                    {on && <span className="inline-flex items-center gap-1 text-[13px] font-bold" style={{ color: GREEN }}><Check className="h-4 w-4" strokeWidth={3} aria-hidden />Chosen</span>}
                  </span>
                </span>
              </button>
              {o.image_url && (
                <button onClick={() => onZoom(o)} aria-label={`See ${o.label} larger`}
                  className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-white">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-black/50"><Maximize2 className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden /></span>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {(own || help) && !writing && (
        <div className="mt-3 flex items-start justify-between gap-3 rounded-xl bg-[#EEF5F0] p-3">
          <p className="min-w-0 whitespace-pre-line text-[15px] font-semibold">{own ? p.selected_value : "We'll recommend one for you."}</p>
          <button disabled={off} onClick={() => post({ id: p.id, action: "clear" }, `${p.id}:clear`, { id: p.id, patch: { ...cleared, help_requested_at: null } })}
            className="shrink-0 text-[14px] font-bold text-[var(--accent-dark)] disabled:opacity-50">Undo</button>
        </div>
      )}
      {p.client_note && writing !== "note" && (
        <p className="mt-3 whitespace-pre-line border-l-2 border-[var(--accent)] pl-3 text-[14px]"><b>Your note:</b> {p.client_note}</p>
      )}

      {writing ? (
        <div className="mt-3 space-y-2">
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} maxLength={600} autoFocus
            aria-label={writing === "own" ? "Describe what you want" : "Note for this choice"}
            placeholder={writing === "own" ? "Describe it, or paste a link" : "Anything we should know about this one"}
            className="w-full resize-none rounded-xl border border-[var(--line)] bg-white p-3 text-[16px] focus:border-[var(--accent)] focus:outline-none" />
          <div className="flex justify-end gap-2">
            <button onClick={() => setWriting(null)} className="btn btn-ghost">Cancel</button>
            <button disabled={off || (writing === "own" && !draft.trim())} onClick={saveText} className="btn btn-primary disabled:opacity-50">{busy === `${p.id}:text` ? "Saving…" : "Save"}</button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-x-5 text-[14px] font-bold text-[var(--accent-dark)]">
          <button disabled={off} onClick={() => open("own")} className="inline-flex min-h-[44px] items-center gap-1.5 disabled:opacity-50"><Pencil className="h-4 w-4" aria-hidden />Something else</button>
          {!help && (
            <button disabled={off} onClick={() => post({ id: p.id, action: "help" }, `${p.id}:help`, { id: p.id, patch: { ...cleared, help_requested_at: new Date().toISOString() } })}
              className="inline-flex min-h-[44px] items-center gap-1.5 disabled:opacity-50"><HelpCircle className="h-4 w-4" aria-hidden />Help me choose</button>
          )}
          <button disabled={off} onClick={() => open("note")} className="inline-flex min-h-[44px] items-center gap-1.5 disabled:opacity-50"><MessageSquare className="h-4 w-4" aria-hidden />{p.client_note ? "Edit note" : "Add a note"}</button>
        </div>
      )}
    </article>
  );
}

function Summary({ sections, onEdit }: { sections: { name: string; rows: PortalDecision[] }[]; onEdit?: (id: string) => void }) {
  return (
    <>
      {sections.map((s) => (
        <section key={s.name} className="card p-4">
          <p className="label">{s.name}</p>
          <ul className="mt-1 divide-y divide-[var(--line)]">
            {s.rows.map((p) => {
              const img = p.options.find((o) => o.id === p.selected_option_id)?.image_url;
              return (
                <li key={p.id} className="flex items-center gap-3 py-2.5">
                  <span className="flex h-12 w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--paper)]">
                    {img
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={img} alt="" className="h-full w-full object-cover" />
                      : p.help_requested_at && p.status !== "selected" ? <HelpCircle className="h-5 w-5 text-[var(--muted)]" aria-hidden /> : <Check className="h-5 w-5 text-[var(--muted)]" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] text-[var(--muted)]">{p.category}</span>
                    <span className="block whitespace-pre-line text-[16px] font-bold leading-snug">{answerText(p)}</span>
                    {p.client_note && <span className="block whitespace-pre-line text-[13px] text-[var(--muted)]">{p.client_note}</span>}
                  </span>
                  {onEdit && <button onClick={() => onEdit(p.id)} aria-label={`Change ${p.category}`} className="min-h-[44px] shrink-0 text-[14px] font-bold text-[var(--accent-dark)]">Change</button>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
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
