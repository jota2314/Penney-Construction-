"use client";

import { useEffect, useState } from "react";
import { Building2, Check, Copy, Download, Sparkles } from "lucide-react";
import { getProjectPermits, markPermitNotRequired, type ProjectPermit } from "@/lib/actions/permits";

interface PermitScopeFields {
  summary: string;
  narrative: string;
  structural: string;
  plumbing: string;
  electrical: string;
  mechanical: string;
  site_demo: string;
}

const TRADE_ROWS: { key: keyof PermitScopeFields; label: string }[] = [
  { key: "structural", label: "Structural" },
  { key: "plumbing", label: "Plumbing" },
  { key: "electrical", label: "Electrical" },
  { key: "mechanical", label: "Mechanical (HVAC/Gas)" },
  { key: "site_demo", label: "Site / Demolition" },
];

const STATUS_LABEL: Record<string, string> = {
  to_file: "To file",
  submitted: "Submitted",
  in_review: "In review",
  payment_due: "Fee due",
  issued: "Issued",
  inspections: "Inspections",
  not_required: "No permit",
};
const EVENT_LABEL: Record<string, string> = {
  submitted: "Application submitted",
  message: "Message from the town",
  attachment: "Attachment added",
  payment_due: "Fee due",
  paid: "Fee paid",
  issued: "Issued",
  schedule_inspection: "Inspection to book",
  inspection_scheduled: "Inspection scheduled",
  inspection_done: "Inspection completed",
};
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }) : "";

// Live permit status for the job. Rows are opened when the contract locks and
// kept current from the town portal notices, so nobody types any of this.
function PermitStatus({ projectId }: { projectId: string }) {
  const [permits, setPermits] = useState<ProjectPermit[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getProjectPermits(projectId)
      .then((rows) => { if (alive) setPermits(rows); })
      .catch(() => { if (alive) setPermits([]); });
    return () => { alive = false; };
  }, [projectId]);

  const noPermit = async (permitId: string) => {
    setBusyId(permitId);
    const res = await markPermitNotRequired(permitId, projectId);
    if (!res.error) setPermits(await getProjectPermits(projectId));
    setBusyId(null);
  };

  if (!permits || permits.length === 0) return null;

  return (
    <div className="space-y-2 border-b p-3">
      {permits.map((p) => (
        <div key={p.id} className="rounded-lg border">
          <div className="flex flex-wrap items-center gap-2 px-3 py-2">
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                p.needs_action
                  ? "bg-amber-500/15 text-amber-600"
                  : p.status === "issued" || p.status === "inspections"
                    ? "bg-green-500/15 text-green-600"
                    : "bg-muted text-muted-foreground"
              }`}
            >
              {STATUS_LABEL[p.status] ?? p.status}
            </span>
            <span className="text-sm font-medium">
              {[p.municipality, p.record_number].filter(Boolean).join(" · ") || "Building permit"}
            </span>
            <span className="ml-auto text-xs text-muted-foreground">
              {p.issued_at ? `Issued ${day(p.issued_at)}` : p.submitted_at ? `Submitted ${day(p.submitted_at)}` : ""}
            </span>
          </div>
          {p.needs_action && p.action_note && (
            <p className="border-t bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">{p.action_note}</p>
          )}
          {p.status === "to_file" && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-3 py-2 text-xs text-muted-foreground">
              {p.estimated_cost != null && <span>Cost of construction {usd(p.estimated_cost)}</span>}
              <span>{p.fee_estimate != null ? `Fee about ${usd(p.fee_estimate)} · ${p.fee_basis}` : "Fee not on file for this town"}</span>
              <button
                type="button"
                onClick={() => noPermit(p.id)}
                disabled={busyId === p.id}
                className="ml-auto rounded-md border px-2 py-1 font-medium hover:bg-muted/50 disabled:opacity-60"
              >
                No permit on this job
              </button>
            </div>
          )}
          {p.events.length > 0 && (
            <ul className="divide-y border-t text-xs">
              {p.events.slice(0, 6).map((e, i) => (
                <li key={i} className="flex gap-2 px-3 py-1.5">
                  <span className="w-14 shrink-0 text-muted-foreground">{day(e.occurred_at)}</span>
                  <span className="min-w-0">
                    <span className="font-medium">{EVENT_LABEL[e.event] ?? e.event}</span>
                    {e.detail ? <span className="text-muted-foreground"> · {e.detail}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}

// A dead-simple "give me the permit description for this job" tool. Jorge (or
// Nicole pulling the permit) clicks Generate, the AI reads the job's scope and
// estimate and returns exactly what the building department asks for — the
// general work plus which trades are touched (structural, plumbing, etc.).
// Everything is editable before he copies it into the town's portal or
// downloads a branded scope sheet to attach.
export function PermitScopeCard({ projectId }: { projectId: string }) {
  const [town, setTown] = useState("");
  const [fields, setFields] = useState<PermitScopeFields | null>(null);
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/generate-permit-description", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, town: town.trim() || undefined }),
      });
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      setFields(json.fields as PermitScopeFields);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const set = (key: keyof PermitScopeFields, value: string) =>
    setFields((f) => (f ? { ...f, [key]: value } : f));

  const asText = (f: PermitScopeFields): string => {
    const lines = [
      f.summary,
      "",
      f.narrative,
      "",
      "TRADES INVOLVED:",
      ...TRADE_ROWS.map((t) => `- ${t.label}: ${f[t.key] || "None"}`),
    ];
    return lines.join("\n").trim();
  };

  const copy = async () => {
    if (!fields) return;
    try {
      await navigator.clipboard.writeText(asText(fields));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Could not copy to clipboard");
    }
  };

  const downloadPdf = async () => {
    if (!fields) return;
    setPdfBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/generate-permit-description/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, town: town.trim() || undefined, fields }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <section id="fin-permit" className="scroll-mt-20 overflow-hidden rounded-2xl border bg-card shadow-sm">
      <div className="flex items-center gap-3 border-b px-4 py-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-500">
          <Building2 className="h-4.5 w-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">Permit Scope</h3>
          <p className="text-xs text-muted-foreground">
            Town-ready description for pulling the permit — no contract, no prices
          </p>
        </div>
      </div>

      <PermitStatus projectId={projectId} />

      <div className="space-y-3 p-3">
        {/* Optional town — different offices ask for different emphasis */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="flex-1">
            <span className="mb-1 block text-[11px] font-medium text-muted-foreground">
              Town / city (optional)
            </span>
            <input
              type="text"
              value={town}
              onChange={(e) => setTown(e.target.value)}
              placeholder="e.g. Reading"
              className="w-full rounded-lg border bg-background px-3 py-2 text-sm"
            />
          </label>
          <button
            type="button"
            onClick={generate}
            disabled={busy}
            className="flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-black hover:bg-amber-400 disabled:opacity-60"
          >
            <Sparkles className="h-4 w-4" />
            {busy ? "Generating…" : fields ? "Regenerate" : "Generate for permitting"}
          </button>
        </div>

        {error && (
          <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-500">{error}</p>
        )}

        {!fields && !busy && (
          <p className="text-xs text-muted-foreground">
            Reads this job&apos;s scope and estimate and writes the plain-English scope the
            building department wants — the general work plus which trades are involved
            (structural, plumbing, electrical, mechanical).
          </p>
        )}

        {fields && (
          <div className="space-y-3">
            <div>
              <span className="mb-1 block text-[11px] font-medium text-muted-foreground">
                Work description (one line)
              </span>
              <textarea
                value={fields.summary}
                onChange={(e) => set("summary", e.target.value)}
                rows={2}
                className="w-full resize-y rounded-lg border bg-background px-3 py-2 text-sm"
              />
            </div>
            <div>
              <span className="mb-1 block text-[11px] font-medium text-muted-foreground">
                Description of work
              </span>
              <textarea
                value={fields.narrative}
                onChange={(e) => set("narrative", e.target.value)}
                rows={3}
                className="w-full resize-y rounded-lg border bg-background px-3 py-2 text-sm"
              />
            </div>

            <div className="rounded-lg border">
              <div className="border-b bg-muted/40 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Trades involved
              </div>
              <div className="divide-y">
                {TRADE_ROWS.map((t) => (
                  <div key={t.key} className="flex items-center gap-2 px-3 py-1.5">
                    <span className="w-32 shrink-0 text-xs font-medium">{t.label}</span>
                    <input
                      type="text"
                      value={fields[t.key]}
                      onChange={(e) => set(t.key, e.target.value)}
                      className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1.5 text-sm"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={copy}
                className="flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium hover:bg-muted/50"
              >
                {copied ? <Check className="h-4 w-4 text-green-500" /> : <Copy className="h-4 w-4" />}
                {copied ? "Copied" : "Copy text"}
              </button>
              <button
                type="button"
                onClick={downloadPdf}
                disabled={pdfBusy}
                className="flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium hover:bg-muted/50 disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                {pdfBusy ? "Building PDF…" : "Download PDF"}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
