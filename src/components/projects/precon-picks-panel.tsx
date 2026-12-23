"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ChevronDown, Eye, EyeOff, HelpCircle, ImagePlus, Images, Loader2, Plus, Send, Trash2, Undo2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { compressImage } from "@/lib/image/compress";
import { STARTER_CHOICES, storedOptions, type StarterChoice } from "@/lib/precon/starter-choices";
import { answeredCount, bySection, isAnswered, pickedValue, pickedVariant } from "@/lib/precon/picks";
import type { SelectionOption } from "@/lib/portal/types";

// Pre-construction choices for one job: load the starter set, adjust it to the
// job, publish, then read what the client picked before pricing. Drafts are
// client_selections rows with is_precon and client_visible = false.

const BUCKET = "project-files";
const COLUMNS = "id, section, category, description, options, status, selected_option_id, selected_value, client_note, help_requested_at, client_visible, estimate_line_item_id, sort_order";

interface PickRow {
  id: string; section: string | null; category: string; description: string | null; options: SelectionOption[];
  status: string; selected_option_id: string | null; selected_value: string | null; client_note: string | null;
  help_requested_at: string | null; client_visible: boolean; estimate_line_item_id: string | null; sort_order: number;
}
interface LineRow { id: string; description: string; section: string | null }

const inputCls = "w-full rounded-md border bg-background px-2 py-1.5 text-sm";
// Lines a finish never prices, even when the words match ("Siding & Trim Removal").
const NOT_A_FINISH = /remov|demo|install|labor|framing|duct|energy|permit/i;
const suggestLine = (match: RegExp | undefined, lines: LineRow[]) =>
  (match && lines.find((l) => match.test(l.description) && !NOT_A_FINISH.test(l.description))?.id) || null;
const newId = () => crypto.randomUUID().slice(0, 8);

export function PreconPicksPanel({ projectId, userId, onChanged }: { projectId: string; userId: string; onChanged?: () => void }) {
  const [rows, setRows] = useState<PickRow[]>([]);
  const [lines, setLines] = useState<LineRow[]>([]);
  const [submittedAt, setSubmittedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const load = useCallback(async () => {
    const sb = createClient();
    const [picks, access, est] = await Promise.all([
      sb.from("client_selections").select(COLUMNS).eq("project_id", projectId).eq("is_precon", true).order("sort_order").order("created_at"),
      sb.from("client_portal_access").select("picks_submitted_at").eq("project_id", projectId).maybeSingle(),
      sb.from("estimates").select("id").eq("project_id", projectId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    const li = est.data
      ? await sb.from("estimate_line_items").select("id, description, section").eq("estimate_id", est.data.id).eq("is_section_header", false).is("change_order_id", null).order("sort_order")
      : { data: [] };
    return {
      rows: (picks.data as PickRow[]) ?? [], lines: (li.data as LineRow[]) ?? [],
      submittedAt: (access.data?.picks_submitted_at as string | null) ?? null, error: picks.error?.message ?? null,
    };
  }, [projectId]);

  const apply = useCallback((r: Awaited<ReturnType<typeof load>>) => {
    setRows(r.rows); setLines(r.lines); setSubmittedAt(r.submittedAt); setLoading(false);
    if (r.error) setError(r.error);
  }, []);
  useEffect(() => {
    let alive = true;
    load().then((r) => { if (alive) apply(r); });
    return () => { alive = false; };
  }, [load, apply]);

  async function run(fn: (sb: ReturnType<typeof createClient>) => PromiseLike<{ error: { message: string } | null }>) {
    setBusy(true); setError(null);
    const { error: e } = await fn(createClient());
    if (e) setError(e.message);
    setConfirming(null);
    apply({ ...(await load()), ...(e ? { error: e.message } : {}) });
    setBusy(false);
    onChanged?.();
    return !e;
  }

  const stamp = () => new Date().toISOString();
  const drafts = rows.filter((r) => !r.client_visible);
  // Answers the office already has stay off the client's page.
  const known = drafts.filter((r) => r.status === "selected");
  const toPublish = drafts.filter((r) => r.status !== "selected");
  const live = rows.filter((r) => r.client_visible);
  const lineName = (id: string | null) => lines.find((l) => l.id === id)?.description ?? null;

  async function addChoices(choices: StarterChoice[]) {
    const base = Math.max(0, ...rows.map((r) => r.sort_order));
    const ok = await run((sb) => sb.from("client_selections").insert(choices.map((c, i) => ({
      project_id: projectId, created_by: userId, is_precon: true, client_visible: false,
      section: c.section, category: c.category, description: c.description, sort_order: base + (i + 1) * 10,
      estimate_line_item_id: suggestLine(c.lineMatch, lines),
      options: storedOptions(c),
    }))));
    if (ok) setAdding(false);
  }
  async function addBlank() {
    await run(async (sb) => {
      const { data, error: e } = await sb.from("client_selections").insert({
        project_id: projectId, created_by: userId, is_precon: true, client_visible: false, section: "The plan", category: "New choice",
        sort_order: Math.max(0, ...rows.map((r) => r.sort_order)) + 10, options: [],
      }).select("id").single();
      if (data) setEditing(data.id as string);
      return { error: e };
    });
    setAdding(false);
  }
  // Publishing something new to a client who already sent their picks opens
  // them back up, so they can answer it. What they picked stays.
  const publishAll = () => run(async (sb) => {
    const r = await sb.from("client_selections").update({ client_visible: true, updated_at: stamp() }).in("id", toPublish.map((d) => d.id));
    if (r.error || !submittedAt) return r;
    return sb.from("client_portal_access").update({ picks_submitted_at: null, picks_submitted_by: null, updated_at: stamp() }).eq("project_id", projectId);
  });
  const setVisible = (r: PickRow, v: boolean) => run((sb) => sb.from("client_selections").update({ client_visible: v, updated_at: stamp() }).eq("id", r.id));
  const reopen = () => run((sb) => sb.from("client_portal_access").update({ picks_submitted_at: null, picks_submitted_by: null, updated_at: stamp() }).eq("project_id", projectId));
  const remove = (r: PickRow) => run((sb) => sb.from("client_selections").delete().eq("id", r.id).eq("client_visible", false).eq("status", "pending"));

  const unready = toPublish.filter((d) => d.options.length < 2);

  if (loading) return null;
  return (
    <section className="rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Images className="h-4 w-4 text-amber-500" />
            <h4 className="text-sm font-semibold">Pre-construction picks</h4>
            {rows.length > 0 && <span className="rounded-full bg-muted px-1.5 text-[11px] font-semibold text-muted-foreground">{rows.length}</span>}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">The client picks from pictures before you price the job. Drafts stay with staff until you publish.{known.length > 0 && ` ${known.length} already answered by us, so the client isn't asked.`}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!adding && <Button size="sm" variant={rows.length ? "outline" : "default"} className="gap-1.5" onClick={() => setAdding(true)}><Plus className="h-3.5 w-3.5" /> Add choices</Button>}
          {toPublish.length > 0 && confirming !== "publish" && (
            <Button size="sm" className="gap-1.5" disabled={busy || unready.length > 0} onClick={() => setConfirming("publish")}><Send className="h-3.5 w-3.5" /> Publish {toPublish.length} to client</Button>
          )}
          {confirming === "publish" && (
            <>
              <Button size="sm" disabled={busy} onClick={publishAll}>Yes, the client can see {toPublish.length === 1 ? "it" : "them"}</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>Cancel</Button>
            </>
          )}
        </div>
      </div>

      {error && <p role="alert" className="mt-2 text-sm text-red-500">{error}</p>}
      {unready.length > 0 && <p className="mt-2 text-xs text-amber-500">Needs at least two options before publishing: {unready.map((u) => u.category).join(", ")}.</p>}

      {submittedAt ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-3">
          <p className="text-sm"><b>The client sent their picks</b> on {new Date(submittedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}. They&apos;re locked and ready to price.</p>
          {confirming === "reopen" ? (
            <span className="flex gap-2">
              <Button size="sm" disabled={busy} onClick={reopen}>Yes, let them change picks</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>Cancel</Button>
            </span>
          ) : <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setConfirming("reopen")}><Undo2 className="h-3.5 w-3.5" /> Reopen</Button>}
        </div>
      ) : live.length > 0 && (
        <p className="mt-3 text-sm"><b>{answeredCount(live)} of {live.length}</b> answered. The client hasn&apos;t sent them yet.</p>
      )}

      {adding && <AddChoices existing={rows} busy={busy} onAdd={addChoices} onBlank={addBlank} onCancel={() => setAdding(false)} />}

      {bySection(rows).map((s) => (
        <div key={s.name} className="mt-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{s.name}</p>
          <ul className="divide-y">
            {s.rows.map((r) => {
              const open = editing === r.id;
              const line = lineName(r.estimate_line_item_id);
              return (
                <li key={r.id} className="py-2">
                  <div className="flex items-start justify-between gap-2">
                    <button className="flex min-w-0 flex-1 items-start gap-2 text-left" aria-expanded={open} onClick={() => setEditing(open ? null : r.id)}>
                      <ChevronDown className={`mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{r.category}</span>
                        {isAnswered(r) ? (
                          <span className="block whitespace-pre-line text-sm text-emerald-500">
                            {r.status === "selected" ? `${r.selected_value}${r.selected_option_id || !r.client_visible ? "" : " (their own)"}` : <span className="inline-flex items-center gap-1 text-amber-500"><HelpCircle className="h-3.5 w-3.5" /> Wants our recommendation</span>}
                          </span>
                        ) : <span className="block text-xs text-muted-foreground">{r.client_visible ? "Not picked yet" : "Draft"} · {r.options.map((o) => o.label).join(", ") || "no options yet"}</span>}
                        {r.client_note && <span className="block whitespace-pre-line text-xs">Note: {r.client_note}</span>}
                        {line && <span className="block text-xs text-muted-foreground">Prices the line: {line}</span>}
                      </span>
                    </button>
                    <span className="flex shrink-0 items-center gap-1">
                      {r.client_visible && <Button size="sm" variant="ghost" disabled={busy} title="Take this choice off the client's page" onClick={() => setVisible(r, false)}><Eye className="h-3.5 w-3.5" /> Shown</Button>}
                      {!r.client_visible && <span className="inline-flex items-center gap-1 px-1 text-xs text-muted-foreground"><EyeOff className="h-3.5 w-3.5" /> {r.status === "selected" ? "We know this" : "Draft"}</span>}
                      {!r.client_visible && r.status === "pending" && (confirming === r.id
                        ? <Button size="sm" variant="destructive" disabled={busy} onClick={() => remove(r)}>Delete</Button>
                        : <Button size="sm" variant="ghost" disabled={busy} aria-label={`Delete ${r.category}`} onClick={() => setConfirming(r.id)}><Trash2 className="h-3.5 w-3.5" /></Button>)}
                    </span>
                  </div>
                  {open && (
                    <ChoiceEditor key={r.id} projectId={projectId} row={r} lines={lines} busy={busy} onCancel={() => setEditing(null)}
                      onSave={async (patch) => { if (await run((sb) => sb.from("client_selections").update({ ...patch, updated_at: stamp() }).eq("id", r.id))) setEditing(null); }} />
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

function AddChoices({ existing, busy, onAdd, onBlank, onCancel }: {
  existing: PickRow[]; busy: boolean; onAdd: (c: StarterChoice[]) => void; onBlank: () => void; onCancel: () => void;
}) {
  const have = useMemo(() => new Set(existing.map((r) => r.category.toLowerCase())), [existing]);
  const available = STARTER_CHOICES.filter((c) => !have.has(c.category.toLowerCase()));
  const [on, setOn] = useState<Set<string>>(() => new Set(available.filter((c) => !c.special).map((c) => c.key)));
  const chosen = available.filter((c) => on.has(c.key));
  const flip = (keys: string[], add: boolean) => setOn((s) => { const n = new Set(s); keys.forEach((k) => (add ? n.add(k) : n.delete(k))); return n; });
  return (
    <div className="mt-3 rounded-lg bg-muted/40 p-3">
      <p className="text-sm font-medium">Which choices does this job need?</p>
      <div className="mt-2 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {bySection(available).map((s) => {
          const keys = s.rows.map((c) => c.key);
          const all = keys.every((k) => on.has(k));
          return (
            <fieldset key={s.name}>
              <label className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <input type="checkbox" checked={all} onChange={() => flip(keys, !all)} /> {s.name}
              </label>
              {s.rows.map((c) => (
                <label key={c.key} className="mt-1 flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={on.has(c.key)} onChange={() => flip([c.key], !on.has(c.key))} /> {c.category}
                </label>
              ))}
            </fieldset>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || chosen.length === 0} onClick={() => onAdd(chosen)}>Add {chosen.length} as draft</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onBlank}>Write my own</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

function ChoiceEditor({ projectId, row, lines, busy, onSave, onCancel }: {
  projectId: string; row: PickRow; lines: LineRow[]; busy: boolean; onSave: (patch: Record<string, unknown>) => void; onCancel: () => void;
}) {
  const [f, setF] = useState({ section: row.section ?? "", category: row.category, description: row.description ?? "", line: row.estimate_line_item_id ?? "", known: row.status === "selected" ? row.selected_value ?? "" : "" });
  const [options, setOptions] = useState<SelectionOption[]>(row.options);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const target = useRef<string | null>(null);

  // Uploaded pictures live in a private bucket: sign them for the thumbnails.
  useEffect(() => {
    let alive = true;
    const mine = row.options.filter((o) => o.image_bucket && o.image_path);
    Promise.all(mine.map(async (o) => [o.id, (await createClient().storage.from(o.image_bucket!).createSignedUrl(o.image_path!, 3600)).data?.signedUrl] as const))
      .then((pairs) => { if (alive) setThumbs((t) => ({ ...Object.fromEntries(pairs.filter((p): p is readonly [string, string] => !!p[1])), ...t })); });
    return () => { alive = false; };
  }, [row.options]);

  const patchOption = (id: string, p: Partial<SelectionOption>) => setOptions((list) => list.map((o) => (o.id === id ? { ...o, ...p } : o)));

  async function upload(file: File) {
    const id = target.current;
    if (!id) return;
    setUploading(id); setProblem(null);
    try {
      const blob = await compressImage(file, 1200);
      const path = `uploads/${projectId}/portal/options/${row.id}-${id}-${Date.now()}.jpg`;
      const { error } = await createClient().storage.from(BUCKET).upload(path, blob, { contentType: "image/jpeg" });
      if (error) throw new Error(error.message);
      patchOption(id, { image_bucket: BUCKET, image_path: path, image_url: undefined });
      setThumbs((t) => ({ ...t, [id]: URL.createObjectURL(blob) }));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Couldn't read that picture. Use a JPG or PNG.");
    }
    setUploading(null);
  }

  function answer() {
    if (row.client_visible) return {};
    const value = f.known.trim();
    if (value === (row.status === "selected" ? row.selected_value : "")) return {};
    const match = options.find((o) => o.label.trim() === value || pickedVariant(o, value));
    return value
      ? { status: "selected", selected_value: value, selected_option_id: match?.id ?? null, selected_by: "Penney", selected_at: new Date().toISOString() }
      : { status: "pending", selected_value: null, selected_option_id: null, selected_by: null, selected_at: null };
  }
  const valid = f.category.trim() && options.every((o) => o.label.trim());
  return (
    <div className="mt-2 space-y-3 rounded-lg bg-muted/40 p-3">
      {row.client_visible && <p className="text-xs text-amber-500">The client can see this one. Changes show on their page when you save.</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs text-muted-foreground">Name<input className={inputCls} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></label>
        <label className="text-xs text-muted-foreground">Room or group<input className={inputCls} value={f.section} onChange={(e) => setF({ ...f, section: e.target.value })} /></label>
        <label className="text-xs text-muted-foreground">What the client reads<input className={inputCls} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
        <label className="text-xs text-muted-foreground">Estimate line it prices (staff only)
          <select className={inputCls} value={f.line} onChange={(e) => setF({ ...f, line: e.target.value })}>
            <option value="">None</option>
            {f.line && !lines.some((l) => l.id === f.line) && <option value={f.line}>A line on an earlier estimate</option>}
            {lines.map((l) => <option key={l.id} value={l.id}>{l.section ? `${l.section}: ` : ""}{l.description}</option>)}
          </select>
        </label>
        {!row.client_visible && (
          <label className="text-xs text-muted-foreground sm:col-span-2">Already know the answer? Pick or type it and the client won&apos;t be asked
            <input className={inputCls} list={`known-${row.id}`} value={f.known} maxLength={600} onChange={(e) => setF({ ...f, known: e.target.value })} />
            <datalist id={`known-${row.id}`}>{options.flatMap((o) => [o.label, ...(o.variant?.values.map((v) => pickedValue(o, v)) ?? [])]).filter(Boolean).map((v) => <option key={v} value={v} />)}</datalist>
          </label>
        )}
      </div>
      <ul className="space-y-2">
        {options.map((o) => {
          const src = thumbs[o.id] ?? o.image_url;
          const picked = row.selected_option_id === o.id;
          return (
            <li key={o.id} className="flex flex-wrap items-center gap-2 rounded-md border bg-background p-2">
              <button type="button" onClick={() => { target.current = o.id; fileRef.current?.click(); }} aria-label={`Change the picture for ${o.label || "this option"}`}
                className="flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded bg-muted">
                {uploading === o.id ? <Loader2 className="h-4 w-4 animate-spin" />
                  // eslint-disable-next-line @next/next/no-img-element
                  : src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <ImagePlus className="h-4 w-4 text-muted-foreground" />}
              </button>
              <div className="min-w-0 flex-1 basis-52 space-y-1">
                <input className={inputCls} value={o.label} placeholder="Option name" aria-label="Option name" onChange={(e) => patchOption(o.id, { label: e.target.value })} />
                <input className={inputCls} value={o.description ?? ""} placeholder="One line about it" aria-label="One line about it" onChange={(e) => patchOption(o.id, { description: e.target.value })} />
                <input className={inputCls} defaultValue={o.variant?.values.join(", ") ?? ""} placeholder="Colors, separated by commas" aria-label={o.variant?.name ?? "Colors"}
                  onChange={(e) => { const values = e.target.value.split(",").map((v) => v.trim()).filter(Boolean); patchOption(o.id, { variant: values.length ? { name: o.variant?.name ?? "Color", values } : undefined }); }} />
              </div>
              <select className="rounded-md border bg-background px-2 py-1.5 text-sm" aria-label="Cost next to the other options" value={o.level ?? ""}
                onChange={(e) => patchOption(o.id, { level: e.target.value ? (Number(e.target.value) as 1 | 2 | 3) : undefined })}>
                <option value="">No cost mark</option><option value="1">$</option><option value="2">$$</option><option value="3">$$$</option>
              </select>
              <Button size="sm" variant="ghost" disabled={picked} title={picked ? "The client picked this one" : "Remove"} aria-label={`Remove ${o.label}`} onClick={() => setOptions((l) => l.filter((x) => x.id !== o.id))}><Trash2 className="h-3.5 w-3.5" /></Button>
            </li>
          );
        })}
      </ul>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) upload(file); }} />
      {problem && <p role="alert" className="text-sm text-red-500">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || !!uploading || !valid} onClick={() => onSave({
          section: f.section.trim() || null, category: f.category.trim(), description: f.description.trim() || null, estimate_line_item_id: f.line || null, ...answer(),
          options: options.map((o) => ({ ...o, label: o.label.trim(), description: o.description?.trim() || undefined })),
        })}>Save</Button>
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setOptions((l) => [...l, { id: newId(), label: "" }])}><Plus className="h-3.5 w-3.5" /> Add option</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
