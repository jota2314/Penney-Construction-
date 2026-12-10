"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search, X } from "lucide-react";
import type { LedgerRow } from "@/lib/finance/preview-data";
import { BAD, IN, monthName, short, usd, usd0 } from "./kit";

/**
 * A searchable list of money records for the Finances design preview. The
 * whole year is already in the page, so every control answers instantly: the
 * search box, the months, the colored lines of the breakdown. Read-only; a
 * row opens the existing record.
 */

const SWATCHES = ["bg-sky-500", "bg-violet-500", "bg-amber-500", "bg-emerald-500", "bg-rose-500", "bg-teal-500", "bg-orange-500", "bg-indigo-400"];
const REST = "bg-foreground/30";
const STATUS = {
  good: "text-emerald-600 dark:text-emerald-400",
  warn: "text-amber-700 dark:text-amber-400",
  bad: "text-red-600 dark:text-red-400",
  neutral: "text-muted-foreground",
} as const;
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const PAGE = 80;

const shift = (iso: string, days: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const longDay = (iso: string) => `${WEEKDAY[new Date(`${iso}T12:00:00Z`).getUTCDay()]}, ${monthName(iso)} ${Number(iso.slice(8, 10))}`;

/** "year", "week", "30", or a month key such as "2026-12". */
function inPeriod(date: string | null, period: string, today: string) {
  if (period === "year") return true;
  if (!date) return false;
  if (period === "week") {
    const monday = shift(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
    return date >= monday && date <= shift(monday, 6);
  }
  if (period === "30") return date >= shift(today, -29) && date <= today;
  return date.slice(0, 7) === period;
}

const amountOf = (r: LedgerRow, tag: string) => (tag ? r.parts.filter((p) => p.tag === tag).reduce((s, p) => s + p.cents, 0) : r.cents ?? 0);

const pill = (on: boolean) =>
  `shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
    on ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"}`;
const field = "h-10 rounded-xl border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function Ledger({
  rows, today, noun, tagLabel, moneyIn = false, periods = true, dateLabel = "", searchHint,
}: {
  rows: LedgerRow[];
  today: string;
  /** Plural, lower case: "bills", "payments". */
  noun: string;
  /** What the colored breakdown splits by: "Category", "Type". */
  tagLabel: string;
  moneyIn?: boolean;
  /** False when the row date is a due date, where months and weeks do not apply. */
  periods?: boolean;
  /** Word after the date in a group header, for example "due". */
  dateLabel?: string;
  searchHint: string;
}) {
  const [query, setQuery] = useState("");
  const [period, setPeriod] = useState("year");
  const [tag, setTag] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState<"date" | "big">("date");
  const [shown, setShown] = useState(PAGE);
  const set = <T,>(setter: (v: T) => void) => (v: T) => { setter(v); setShown(PAGE); };

  const year = today.slice(0, 4);
  const thisMonth = today.slice(0, 7);
  const statuses = useMemo(() => [...new Set(rows.map((r) => r.status))].sort(), [rows]);
  // Colors are fixed by a tag's size over the whole year, so a filter never recolors the page.
  const color = useMemo(() => {
    const totals = new Map<string, number>();
    for (const r of rows) for (const p of r.parts) totals.set(p.tag, (totals.get(p.tag) ?? 0) + Math.abs(p.cents));
    const ranked = [...totals].sort((a, b) => b[1] - a[1]).map(([name]) => name);
    return (name: string) => SWATCHES[ranked.indexOf(name)] ?? REST;
  }, [rows]);

  const tokens = useMemo(() => query.toLowerCase().replace(/[$,]/g, "").split(/\s+/).filter(Boolean), [query]);

  // Search and status apply everywhere; the month chart ignores the period and the breakdown ignores the tag,
  // so each one keeps showing the choices around the current pick.
  const searched = useMemo(
    () => rows.filter((r) => (!status || r.status === status) && tokens.every((t) => r.text.includes(t))),
    [rows, tokens, status],
  );
  const timed = useMemo(() => (periods ? searched.filter((r) => inPeriod(r.date, period, today)) : searched), [searched, period, today, periods]);
  const filtered = useMemo(() => {
    const list = tag ? timed.filter((r) => r.parts.some((p) => p.tag === tag)) : [...timed];
    if (sort === "big") list.sort((a, b) => Math.abs(b.cents ?? 0) - Math.abs(a.cents ?? 0));
    else if (dateLabel) list.sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
    return list;
  }, [timed, tag, sort, dateLabel]);

  const breakdown = useMemo(() => {
    const totals = new Map<string, number>();
    for (const r of timed) for (const p of r.parts) totals.set(p.tag, (totals.get(p.tag) ?? 0) + p.cents);
    return [...totals].map(([name, cents]) => ({ name, cents })).sort((a, b) => b.cents - a.cents);
  }, [timed]);
  const breakdownTop = breakdown.reduce((s, b) => s + Math.max(0, b.cents), 0);

  const months = useMemo(() => {
    const totals = new Map<string, number>();
    for (const r of searched) {
      if (!r.date || r.date.slice(0, 4) !== year) continue;
      const part = tag ? r.parts.filter((p) => p.tag === tag).reduce((s, p) => s + p.cents, 0) : r.cents ?? 0;
      if (tag && !r.parts.some((p) => p.tag === tag)) continue;
      totals.set(r.date.slice(0, 7), (totals.get(r.date.slice(0, 7)) ?? 0) + part);
    }
    return Array.from({ length: Number(today.slice(5, 7)) }, (_, i) => {
      const key = `${year}-${String(i + 1).padStart(2, "0")}`;
      return { key, cents: totals.get(key) ?? 0 };
    });
  }, [searched, tag, year, today]);
  const peak = Math.max(1, ...months.map((m) => m.cents));

  // With a tag picked, a split bill counts only the part on that tag.
  const totalCents = filtered.reduce((s, r) => s + amountOf(r, tag), 0);
  const openCents = filtered.reduce((s, r) => s + (r.openCents ?? 0), 0);
  const hasOpen = rows.some((r) => r.openCents !== null);
  const unknown = filtered.filter((r) => r.cents === null).length;
  const filtering = !!query || !!tag || !!status || period !== "year";
  const reset = () => { setQuery(""); setTag(""); setStatus(""); setPeriod("year"); setShown(PAGE); };
  const periodName = period === "year" ? year : period === "week" ? "this week" : period === "30" ? "the last 30 days" : `${monthName(period)} ${year}`;

  const visible = filtered.slice(0, shown);
  const grouped = sort === "date";
  const dayTotals = useMemo(() => {
    const totals = new Map<string, { count: number; cents: number }>();
    for (const r of filtered) {
      const key = r.date ?? "";
      const d = totals.get(key) ?? { count: 0, cents: 0 };
      d.count++; d.cents += amountOf(r, tag);
      totals.set(key, d);
    }
    return totals;
  }, [filtered, tag]);

  return (
    <div>
      {/* Headline: the number, what it is made of, and when it happened. */}
      <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]" aria-live="polite">
        <div className="min-w-0">
          <p className="text-[13px] text-muted-foreground">
            {filtered.length.toLocaleString("en-US")} {noun}{tag ? `, ${tag}` : ""}{periods ? `, ${periodName}` : ""}
          </p>
          <p className={`mt-1 text-4xl font-extrabold tabular-nums tracking-tight [overflow-wrap:anywhere] sm:text-5xl ${moneyIn ? IN : ""}`}>{usd(totalCents)}</p>
          <p className="mt-2 text-[13px] text-muted-foreground">
            {hasOpen && !tag && openCents !== totalCents && <>{usd(openCents)} still open. </>}
            {tag && <>Split bills count only their {tag} part. </>}
            {unknown > 0 && <span className={BAD}>{unknown} with no amount. </span>}
            {filtering && <button type="button" onClick={reset} className="font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Clear everything</button>}
          </p>

          {breakdown.length > 1 && (
            <div className="mt-5">
              <div className="flex h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${tagLabel} breakdown`}>
                {breakdown.filter((b) => b.cents > 0).map((b) => (
                  <div key={b.name} className={`h-full ${color(b.name)} ${tag && tag !== b.name ? "opacity-25" : ""}`} style={{ width: `${(b.cents / breakdownTop) * 100}%` }} />
                ))}
              </div>
              <ul className="mt-3 flex flex-wrap gap-1.5">
                {breakdown.map((b) => {
                  const on = tag === b.name;
                  return (
                    <li key={b.name}>
                      <button type="button" onClick={() => set(setTag)(on ? "" : b.name)} aria-pressed={on}
                        className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? "border-foreground bg-muted" : "border-transparent bg-muted/50 hover:bg-muted"}`}>
                        <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${color(b.name)}`} />
                        <span className="font-semibold">{b.name}</span>
                        <span className="tabular-nums text-muted-foreground">{usd0(b.cents)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        {periods && (
          <div className="min-w-0">
            <p className="text-[13px] text-muted-foreground">{year} by month{tag ? `, ${tag}` : ""}. Click a month.</p>
            <div className="mt-2 overflow-x-auto">
              <div className="grid min-w-[440px] gap-x-1" style={{ gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))` }}>
                {months.map((m) => {
                  const on = period === m.key;
                  return (
                    <button key={m.key} type="button" onClick={() => set(setPeriod)(on ? "year" : m.key)} aria-pressed={on}
                      aria-label={`${monthName(m.key)}: ${usd0(m.cents)}`}
                      className={`group min-w-0 rounded-lg px-0.5 pb-1 pt-2 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? "bg-muted" : "hover:bg-muted/50"}`}>
                      <span className="flex h-24 items-end justify-center border-b">
                        <span className={`w-2/3 max-w-8 rounded-t group-hover:bg-primary ${on ? "bg-primary" : period.length === 7 ? "bg-foreground/25" : moneyIn ? "bg-emerald-500" : tag ? color(tag) : "bg-foreground/70"}`}
                          style={{ height: `${Math.max(m.cents > 0 ? 2 : 0, (Math.max(0, m.cents) / peak) * 100)}%` }} />
                      </span>
                      <span className={`mt-1 block text-xs ${on ? "font-bold" : "font-semibold"}`}>{monthName(m.key)}</span>
                      <span className="block text-[11px] tabular-nums text-muted-foreground">{m.cents ? short(m.cents) : ""}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="mt-6 flex flex-col gap-2 lg:flex-row lg:items-center">
        <div className="relative min-w-0 flex-1">
          <Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" value={query} onChange={(e) => set(setQuery)(e.target.value)} placeholder={searchHint} aria-label={`Search ${noun}`}
            className="h-11 w-full rounded-xl border bg-background pl-10 pr-10 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm [&::-webkit-search-cancel-button]:hidden" />
          {query && (
            <button type="button" onClick={() => set(setQuery)("")} aria-label="Clear search"
              className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <X aria-hidden className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {periods && (
            <div role="group" aria-label="Period" className="flex max-w-full gap-1 overflow-x-auto rounded-xl border bg-background p-1 [scrollbar-width:none]">
              {[["year", "All year"], [thisMonth, "This month"], ["week", "This week"], ["30", "30 days"]].map(([key, label]) => (
                <button key={key} type="button" onClick={() => set(setPeriod)(key)} aria-pressed={period === key} className={pill(period === key)}>{label}</button>
              ))}
            </div>
          )}
          <select value={status} onChange={(e) => set(setStatus)(e.target.value)} aria-label="Status" className={field}>
            <option value="">Any status</option>
            {statuses.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <div role="group" aria-label="Order" className="flex gap-1 rounded-xl border bg-background p-1">
            <button type="button" onClick={() => setSort("date")} aria-pressed={sort === "date"} className={pill(sort === "date")}>By day</button>
            <button type="button" onClick={() => setSort("big")} aria-pressed={sort === "big"} className={pill(sort === "big")}>Largest</button>
          </div>
        </div>
      </div>

      {/* Rows */}
      {visible.length ? (
        <div className="mt-4 overflow-hidden rounded-xl border">
          <ul>
            {visible.map((r, i) => {
              const header = grouped && (i === 0 || visible[i - 1].date !== r.date);
              const group = dayTotals.get(r.date ?? "");
              const credit = r.cents !== null && r.cents < 0;
              const cells = (
                <>
                  <span className="col-start-1 row-start-1 min-w-0">
                    <span className="block truncate text-sm font-semibold">{r.name}</span>
                    {r.note && <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">{r.note}</span>}
                  </span>
                  <span className="col-start-1 min-w-0 text-[13px] text-muted-foreground md:col-start-2 md:row-start-1">
                    <span className="block truncate text-foreground/80">{r.detail || "No job"}</span>
                    {r.ref && <span className="mt-0.5 block truncate tabular-nums">#{r.ref}</span>}
                  </span>
                  <span className="col-start-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[13px] md:col-start-3 md:row-start-1">
                    {r.parts.map((p) => (
                      <span key={p.tag} className="flex items-center gap-1.5 whitespace-nowrap">
                        <span aria-hidden className={`h-2 w-2 rounded-full ${color(p.tag)}`} />{p.tag}
                      </span>
                    ))}
                  </span>
                  <span className="col-start-2 row-start-1 text-right md:col-start-4">
                    <span className={`block text-sm font-bold tabular-nums ${moneyIn || credit ? IN : ""}`}>{r.cents === null ? "No amount" : usd(r.cents)}</span>
                    <span className={`mt-0.5 block text-[13px] ${STATUS[r.tone]}`}>
                      {r.openCents !== null && r.openCents > 0 && r.openCents !== r.cents ? `${usd(r.openCents)} open` : r.status}
                    </span>
                  </span>
                </>
              );
              const layout = "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 px-4 py-3 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_8.5rem]";
              return (
                <li key={r.id} className={i > 0 && !header ? "border-t" : ""}>
                  {header && (
                    <div className={`flex items-baseline justify-between gap-4 bg-muted/50 px-4 py-2 text-[13px] ${i > 0 ? "border-t" : ""}`}>
                      <span className="font-bold">{r.date ? `${longDay(r.date)}${dateLabel ? ` ${dateLabel}` : ""}` : "No date"}</span>
                      {group && <span className="tabular-nums text-muted-foreground">{group.count} {group.count === 1 ? noun.replace(/s$/, "") : noun}, <span className="font-semibold text-foreground">{usd(group.cents)}</span></span>}
                    </div>
                  )}
                  {r.href
                    ? <Link href={r.href} className={`${layout} hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring`}>{cells}</Link>
                    : <div className={layout}>{cells}</div>}
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <p className="mt-4 rounded-xl bg-muted/40 px-4 py-10 text-center text-sm text-muted-foreground">
          No {noun} match. Try fewer words or a different month, or{" "}
          <button type="button" onClick={reset} className="font-semibold text-primary underline-offset-4 hover:underline">clear everything</button>.
        </p>
      )}

      {filtered.length > shown && (
        <button type="button" onClick={() => setShown((n) => n + PAGE * 2)}
          className="mt-4 h-11 w-full rounded-xl border text-sm font-semibold hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Show more ({(filtered.length - shown).toLocaleString("en-US")} left)
        </button>
      )}
    </div>
  );
}
