import { bySection, isAnswered } from "@/lib/precon/picks";

export interface EstimatePickRow {
  id: string; section: string | null; category: string; status: string; selected_value: string | null;
  client_note: string | null; help_requested_at: string | null;
  estimate_line_items: { description: string } | { description: string }[] | null;
}

/** What the client picked on the portal, on top of the estimate it prices. */
export function ClientPicksSummary({ picks, submittedAt }: { picks: EstimatePickRow[]; submittedAt: string | null }) {
  if (picks.length === 0) return null;
  const answered = picks.filter(isAnswered).length;
  return (
    <details open={!!submittedAt} className="rounded-xl border bg-card p-4">
      <summary className="cursor-pointer text-sm font-semibold">
        Client picks: {answered} of {picks.length}
        <span className="ml-2 font-normal text-muted-foreground">
          {submittedAt ? `sent ${new Date(submittedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })}, ready to price` : "not final yet"}
        </span>
      </summary>
      <div className="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {bySection(picks).map((s) => (
          <div key={s.name}>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{s.name}</p>
            <dl className="mt-1 space-y-2">
              {s.rows.map((p) => {
                const line = Array.isArray(p.estimate_line_items) ? p.estimate_line_items[0] : p.estimate_line_items;
                return (
                  <div key={p.id}>
                    <dt className="text-xs text-muted-foreground">{p.category}{line ? ` · ${line.description}` : ""}</dt>
                    <dd className={`whitespace-pre-line text-sm font-medium ${isAnswered(p) ? "" : "text-muted-foreground"}`}>
                      {p.status === "selected" ? p.selected_value : p.help_requested_at ? "Wants our recommendation" : "Not picked yet"}
                      {p.client_note && <span className="block text-xs font-normal">Note: {p.client_note}</span>}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </div>
        ))}
      </div>
    </details>
  );
}
