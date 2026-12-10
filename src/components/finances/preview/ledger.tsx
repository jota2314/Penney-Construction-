"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search, X } from "lucide-react";
import type { LedgerRow } from "@/lib/finance/preview-data";
import { BAD, Chip, IN, dayShort, usd } from "./kit";

/**
 * A searchable list of money records for the Finances design preview. The
 * whole year is already in the page, so typing filters instantly: no request,
 * no waiting. Read-only; every row opens the existing record.
 */

const PERIODS = [
  { key: "year", label: "This year" },
  { key: "month", label: "This month" },
  { key: "last", label: "Last month" },
  { key: "week", label: "This week" },
  { key: "30", label: "Last 30 days" },
] as const;
type PeriodKey = (typeof PERIODS)[number]["key"];

const shift = (iso: string, days: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

function bounds(period: PeriodKey, today: string): [string, string] {
  const month = today.slice(0, 7);
  if (period === "month") return [`${month}-01`, `${month}-31`];
  if (period === "last") {
    const prev = shift(`${month}-01`, -1).slice(0, 7);
    return [`${prev}-01`, `${prev}-31`];
  }
  if (period === "week") {
    const monday = shift(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
    return [monday, shift(monday, 6)];
  }
  if (period === "30") return [shift(today, -29), today];
  return ["0000", "9999"];
}

const field = "h-11 rounded-xl border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const PAGE = 60;

export function Ledger({
  rows, today, noun, tagLabel, moneyIn = false, periods = true, dateLabel = "", searchHint,
}: {
  rows: LedgerRow[];
  today: string;
  /** Plural, lower case: "bills", "payments". */
  noun: string;
  tagLabel: string;
  moneyIn?: boolean;
  periods?: boolean;
  /** Word in front of the date on each row, for example "Due". */
  dateLabel?: string;
  searchHint: string;
}) {
  const [query, setQuery] = useState("");
  const [period, setPeriod] = useState<PeriodKey>("year");
  const [tag, setTag] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState<"new" | "big">("new");
  const [shown, setShown] = useState(PAGE);

  const tags = useMemo(() => [...new Set(rows.flatMap((r) => r.tag.split(", ")))].sort(), [rows]);
  const statuses = useMemo(() => [...new Set(rows.map((r) => r.status))].sort(), [rows]);

  const filtered = useMemo(() => {
    const tokens = query.toLowerCase().replace(/[$,]/g, "").split(/\s+/).filter(Boolean);
    const [from, to] = bounds(period, today);
    const list = rows.filter((r) => {
      if (periods && period !== "year" && (!r.date || r.date < from || r.date > to)) return false;
      if (tag && !r.tag.split(", ").includes(tag)) return false;
      if (status && r.status !== status) return false;
      return tokens.every((t) => r.text.includes(t));
    });
    if (sort === "big") list.sort((a, b) => Math.abs(b.cents ?? 0) - Math.abs(a.cents ?? 0));
    return list;
  }, [rows, query, period, tag, status, sort, today, periods]);

  const totalCents = filtered.reduce((sum, r) => sum + (r.cents ?? 0), 0);
  const openCents = filtered.reduce((sum, r) => sum + (r.openCents ?? 0), 0);
  const hasOpen = rows.some((r) => r.openCents !== null);
  const unknown = filtered.filter((r) => r.cents === null).length;
  const filtering = !!query || !!tag || !!status || period !== "year";
  const reset = () => { setQuery(""); setTag(""); setStatus(""); setPeriod("year"); setShown(PAGE); };
  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setShown(PAGE); };

  return (
    <div>
      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search" value={query} onChange={(e) => change(setQuery)(e.target.value)}
            placeholder={searchHint} aria-label={`Search ${noun}`}
            className="h-12 w-full rounded-xl border bg-background pl-10 pr-10 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button type="button" onClick={() => change(setQuery)("")} aria-label="Clear search"
              className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <X aria-hidden className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {periods && (
            <div role="group" aria-label="Period" className="flex max-w-full gap-1 overflow-x-auto rounded-xl border bg-background p-1 [scrollbar-width:none]">
              {PERIODS.map((p) => (
                <button key={p.key} type="button" onClick={() => change(setPeriod)(p.key)} aria-pressed={period === p.key}
                  className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    period === p.key ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"}`}>
                  {p.label}
                </button>
              ))}
            </div>
          )}
          <select value={tag} onChange={(e) => change(setTag)(e.target.value)} aria-label={tagLabel} className={field}>
            <option value="">{tagLabel}: all</option>
            {tags.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select value={status} onChange={(e) => change(setStatus)(e.target.value)} aria-label="Status" className={field}>
            <option value="">Status: all</option>
            {statuses.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as "new" | "big")} aria-label="Sort" className={field}>
            <option value="new">{dateLabel ? "Soonest first" : "Newest first"}</option>
            <option value="big">Largest first</option>
          </select>
        </div>
      </div>

      <div aria-live="polite" className="mt-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-y py-3">
        <p className="text-sm">
          <span className="font-bold tabular-nums">{filtered.length.toLocaleString("en-US")}</span>
          <span className="text-muted-foreground"> {filtering ? `of ${rows.length.toLocaleString("en-US")} ` : ""}{noun}</span>
          {filtering && <button type="button" onClick={reset} className="ml-3 font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Clear filters</button>}
        </p>
        <p className="text-sm tabular-nums">
          <span className="text-muted-foreground">Total </span>
          <span className={`text-lg font-bold ${moneyIn ? IN : ""}`}>{usd(totalCents)}</span>
          {hasOpen && openCents !== totalCents && <span className="text-muted-foreground">, {usd(openCents)} still open</span>}
          {unknown > 0 && <span className={BAD}>, {unknown} with no amount</span>}
        </p>
      </div>

      {filtered.length ? (
        <ul className="divide-y">
          {filtered.slice(0, shown).map((r) => {
            const body = (
              <>
                <div className="w-14 shrink-0 pt-0.5 text-[13px] tabular-nums text-muted-foreground">
                  {r.date ? dayShort(r.date) : "No date"}
                  {dateLabel && r.date && <span className="block text-[11px]">{dateLabel}</span>}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold [overflow-wrap:anywhere]">{r.name}</p>
                  <p className="mt-0.5 text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
                    {[r.detail, r.ref ? `#${r.ref}` : null].filter(Boolean).join(", ") || "No job"}
                  </p>
                  {r.note && <p className="mt-0.5 line-clamp-2 text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{r.note}</p>}
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <Chip>{r.tag}</Chip>
                    <Chip tone={r.tone}>{r.status}</Chip>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <p className={`text-sm font-bold tabular-nums ${r.cents !== null && (moneyIn || r.cents < 0) ? IN : ""}`}>
                    {r.cents === null ? "No amount" : usd(r.cents)}
                  </p>
                  {r.openCents !== null && r.openCents > 0 && r.openCents !== r.cents && (
                    <p className="mt-0.5 text-[13px] tabular-nums text-muted-foreground">{usd(r.openCents)} open</p>
                  )}
                </div>
              </>
            );
            return (
              <li key={r.id}>
                {r.href
                  ? <Link href={r.href} className="-mx-2 flex items-start gap-3 rounded-lg px-2 py-3 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{body}</Link>
                  : <div className="flex items-start gap-3 py-3">{body}</div>}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-4 rounded-xl bg-muted/40 px-4 py-8 text-center text-sm text-muted-foreground">
          No {noun} match. Try fewer words, a different period, or clear the filters.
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
