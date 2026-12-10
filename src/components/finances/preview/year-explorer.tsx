"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search, X } from "lucide-react";
import type { ExplorerLine } from "@/lib/finance/preview-data";
import { dayShort, monthName, short, usd, usd0 } from "./kit";

/**
 * Click-through view of the year's money out. Pick a book (bank or overhead),
 * pick a line, pick a month, search inside it. Every total on screen is the
 * sum of the rows underneath it, so the list always explains the number.
 */

export type ExplorerBook = {
  key: string;
  label: string;
  /** One sentence on what this book counts. */
  about: string;
  lines: ExplorerLine[];
  /** Month keys (YYYY-MM) that are complete in this book; later ones are flagged. */
  through: string | null;
  /** Collections per month, when a share of revenue makes sense. */
  revenue?: { key: string; cents: number }[];
  footnote?: string;
};

const PAGE = 40;
const sum = (rows: ExplorerLine[]) => rows.reduce((s, r) => s + r.cents, 0);
const pct = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(part / whole < 0.1 ? 1 : 0)}%` : "0%");

export function YearExplorer({ books, year, today }: { books: ExplorerBook[]; year: number; today: string }) {
  const [bookKey, setBookKey] = useState(books[0].key);
  const [group, setGroup] = useState<string | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);

  const book = books.find((b) => b.key === bookKey) ?? books[0];
  const months = useMemo(
    () => Array.from({ length: Number(today.slice(5, 7)) }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`),
    [year, today],
  );
  const pick = <T,>(set: (v: T) => void) => (v: T) => { set(v); setShown(PAGE); };
  const switchBook = (key: string) => { setBookKey(key); setGroup(null); setQuery(""); setShown(PAGE); };

  const inMonth = useMemo(() => (month ? book.lines.filter((l) => l.date.slice(0, 7) === month) : book.lines), [book, month]);
  const groups = useMemo(() => {
    const totals = new Map<string, { cents: number; count: number }>();
    for (const l of inMonth) {
      const g = totals.get(l.group) ?? { cents: 0, count: 0 };
      g.cents += l.cents; g.count++;
      totals.set(l.group, g);
    }
    return [...totals].map(([label, v]) => ({ label, ...v })).sort((a, b) => b.cents - a.cents);
  }, [inMonth]);
  const total = sum(inMonth);
  const top = Math.max(1, ...groups.map((g) => g.cents));
  const selected = group && groups.some((g) => g.label === group) ? group : null;

  // The month chart follows the selected line but ignores the month filter, so it stays a full year.
  const byMonth = useMemo(() => {
    const rows = selected ? book.lines.filter((l) => l.group === selected) : book.lines;
    const totals = new Map<string, number>();
    for (const l of rows) totals.set(l.date.slice(0, 7), (totals.get(l.date.slice(0, 7)) ?? 0) + l.cents);
    return months.map((key) => ({ key, cents: totals.get(key) ?? 0 }));
  }, [book, selected, months]);
  const peak = Math.max(1, ...byMonth.map((m) => m.cents));
  const active = byMonth.filter((m) => m.cents > 0);
  const average = active.length ? Math.round(sum(selected ? book.lines.filter((l) => l.group === selected) : book.lines) / active.length) : 0;

  const scoped = useMemo(() => (selected ? inMonth.filter((l) => l.group === selected) : inMonth), [inMonth, selected]);
  const payees = useMemo(() => {
    const totals = new Map<string, { cents: number; count: number }>();
    for (const l of scoped) {
      const p = totals.get(l.payee) ?? { cents: 0, count: 0 };
      p.cents += l.cents; p.count++;
      totals.set(l.payee, p);
    }
    return [...totals].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.cents - a.cents);
  }, [scoped]);
  const scopedTotal = sum(scoped);

  const found = useMemo(() => {
    const tokens = query.toLowerCase().replace(/[$,]/g, "").split(/\s+/).filter(Boolean);
    const rows = tokens.length
      ? scoped.filter((l) => {
          const text = `${l.payee} ${l.ref ?? ""} ${l.detail ?? ""} ${l.group} ${(l.cents / 100).toFixed(2)} ${l.date}`.toLowerCase();
          return tokens.every((t) => text.includes(t));
        })
      : scoped;
    return [...rows].sort((a, b) => b.date.localeCompare(a.date) || b.cents - a.cents);
  }, [scoped, query]);

  const revenue = book.revenue ? (month ? book.revenue.find((r) => r.key === month)?.cents ?? 0 : book.revenue.filter((r) => !book.through || r.key <= book.through).reduce((s, r) => s + r.cents, 0)) : null;
  const revenueBase = book.revenue && !month && book.through ? sum(book.lines.filter((l) => l.date.slice(0, 7) <= book.through!)) : total;
  const incomplete = (key: string) => !!book.through && key > book.through;
  const scopeLabel = `${selected ?? "Everything"}${month ? `, ${monthName(month)}` : `, ${year}`}`;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border bg-card p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div role="group" aria-label="Which money" className="flex max-w-full gap-1 overflow-x-auto rounded-xl border bg-background p-1 [scrollbar-width:none]">
            {books.map((b) => (
              <button key={b.key} type="button" onClick={() => switchBook(b.key)} aria-pressed={b.key === book.key}
                className={`shrink-0 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  b.key === book.key ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"}`}>
                {b.label}
              </button>
            ))}
          </div>
          {(selected || month || query) && (
            <button type="button" onClick={() => { setGroup(null); setMonth(null); setQuery(""); setShown(PAGE); }}
              className="text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Back to the whole year
            </button>
          )}
        </div>
        <p className="mt-3 text-[13px] text-muted-foreground">{book.about}</p>

        <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-4" aria-live="polite">
          <div className="min-w-0">
            <p className="text-[13px] text-muted-foreground">{scopeLabel}</p>
            <p className="mt-1 text-3xl font-bold tabular-nums tracking-tight sm:text-[2.6rem] sm:leading-none">{usd(scopedTotal)}</p>
            <p className="mt-1.5 text-[13px] text-muted-foreground">{scoped.length.toLocaleString("en-US")} {scoped.length === 1 ? "payment" : "payments"}{selected ? `, ${pct(scopedTotal, total)} of the total` : ""}</p>
          </div>
          <div className="min-w-0">
            <p className="text-[13px] text-muted-foreground">Average month{selected ? `, ${selected}` : ""}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{usd0(average)}</p>
            <p className="mt-1.5 text-[13px] text-muted-foreground">Across {active.length} {active.length === 1 ? "month" : "months"} with activity</p>
          </div>
          <div className="min-w-0">
            <p className="text-[13px] text-muted-foreground">Largest {selected ? "payee" : "line"}</p>
            <p className="mt-1 truncate text-2xl font-bold tracking-tight">{(selected ? payees[0]?.name : groups[0]?.label) ?? "None"}</p>
            <p className="mt-1.5 text-[13px] tabular-nums text-muted-foreground">{usd0((selected ? payees[0]?.cents : groups[0]?.cents) ?? 0)}</p>
          </div>
          {revenue !== null && (
            <div className="min-w-0">
              <p className="text-[13px] text-muted-foreground">Share of money collected</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">{revenue > 0 ? pct(selected ? scopedTotal : revenueBase, revenue) : "No collections"}</p>
              <p className="mt-1.5 text-[13px] text-muted-foreground">{usd0(revenue)} collected{month ? ` in ${monthName(month)}` : book.through ? ` through ${monthName(book.through)}` : ""}</p>
            </div>
          )}
        </div>

        <div className="mt-7">
          <p className="text-[13px] text-muted-foreground">By month. Click a month to look inside it.</p>
          <div className="mt-3 overflow-x-auto">
            <div className="grid min-w-[560px] gap-x-1.5" style={{ gridTemplateColumns: `repeat(${byMonth.length}, minmax(0, 1fr))` }}>
              {byMonth.map((m) => {
                const on = month === m.key;
                return (
                  <button key={m.key} type="button" onClick={() => pick(setMonth)(on ? null : m.key)} aria-pressed={on}
                    aria-label={`${monthName(m.key)}: ${usd0(m.cents)}`}
                    className={`group min-w-0 rounded-lg px-1 pb-1.5 pt-2 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? "bg-muted" : "hover:bg-muted/50"}`}>
                    <span className="flex h-28 items-end justify-center border-b">
                      <span className={`w-2/3 max-w-9 rounded-t ${on ? "bg-primary" : month ? "bg-foreground/25" : incomplete(m.key) ? "bg-foreground/35" : "bg-foreground/70"} group-hover:bg-primary`}
                        style={{ height: `${Math.max(m.cents > 0 ? 2 : 0, (m.cents / peak) * 100)}%` }} />
                    </span>
                    <span className={`mt-1.5 block text-xs ${on ? "font-bold" : "font-semibold"}`}>{monthName(m.key)}</span>
                    <span className="block text-[11px] tabular-nums text-muted-foreground">{m.cents ? short(m.cents) : ""}</span>
                  </button>
                );
              })}
            </div>
          </div>
          {book.footnote && <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">{book.footnote}</p>}
        </div>
      </section>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <section className="min-w-0 rounded-2xl border bg-card p-5 sm:p-6">
          <h2 className="text-lg font-bold tracking-tight">Where it went</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">{month ? monthName(month) : year}. Click a line to see who was paid.</p>
          {groups.length ? (
            <ul className="mt-4 space-y-1">
              {groups.map((g) => {
                const on = selected === g.label;
                return (
                  <li key={g.label}>
                    <button type="button" onClick={() => { pick(setGroup)(on ? null : g.label); setQuery(""); }} aria-pressed={on}
                      className={`w-full rounded-xl px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? "bg-muted" : "hover:bg-muted/50"}`}>
                      <span className="flex items-baseline justify-between gap-3 text-sm">
                        <span className={`min-w-0 truncate ${on ? "font-bold" : "font-semibold"}`}>{g.label}</span>
                        <span className="shrink-0 tabular-nums"><span className="font-bold">{usd0(g.cents)}</span><span className="ml-2 inline-block w-10 text-right text-muted-foreground">{pct(g.cents, total)}</span></span>
                      </span>
                      <span className="mt-2 block h-2 overflow-hidden rounded-full bg-background">
                        <span className={`block h-full rounded-full ${on ? "bg-primary" : selected ? "bg-foreground/30" : "bg-foreground/70"}`} style={{ width: `${Math.max(1, (g.cents / top) * 100)}%` }} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : <p className="mt-4 rounded-xl bg-muted/40 px-4 py-6 text-sm text-muted-foreground">Nothing recorded {month ? `in ${monthName(month)}` : "this year"}.</p>}
          <p className="mt-4 flex items-baseline justify-between border-t pt-3 text-sm">
            <span className="text-muted-foreground">Total{month ? `, ${monthName(month)}` : ""}</span>
            <span className="text-lg font-bold tabular-nums">{usd(total)}</span>
          </p>
        </section>

        <section className="min-w-0 rounded-2xl border bg-card p-5 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="text-lg font-bold tracking-tight [overflow-wrap:anywhere]">{selected ?? "Every payment"}</h2>
            <p className="text-sm tabular-nums"><span className="font-bold">{usd(scopedTotal)}</span><span className="text-muted-foreground">, {month ? monthName(month) : year}</span></p>
          </div>

          {payees.length > 1 && (
            <>
              <p className="mt-4 text-[13px] text-muted-foreground">Who got the most. Click a name to see only their payments.</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {payees.slice(0, 8).map((p) => {
                  const on = query === p.name;
                  return (
                    <li key={p.name} className="max-w-full">
                      <button type="button" onClick={() => pick(setQuery)(on ? "" : p.name)} aria-pressed={on}
                        className={`flex max-w-full items-baseline gap-2 rounded-full border px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? "border-foreground bg-foreground text-background" : "hover:bg-muted/60"}`}>
                        <span className="min-w-0 truncate font-semibold">{p.name}</span>
                        <span className={`shrink-0 tabular-nums ${on ? "" : "text-muted-foreground"}`}>{usd0(p.cents)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          <div className="relative mt-4">
            <Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input type="search" value={query} onChange={(e) => pick(setQuery)(e.target.value)} aria-label="Search these payments"
              placeholder="Search by name, check number or amount"
              className="h-11 w-full rounded-xl border bg-background pl-10 pr-10 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm [&::-webkit-search-cancel-button]:hidden" />
            {query && (
              <button type="button" onClick={() => pick(setQuery)("")} aria-label="Clear search"
                className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <X aria-hidden className="h-4 w-4" />
              </button>
            )}
          </div>
          {query && (
            <p aria-live="polite" className="mt-3 text-sm tabular-nums">
              <span className="font-bold">{found.length.toLocaleString("en-US")}</span><span className="text-muted-foreground"> of {scoped.length.toLocaleString("en-US")} payments, </span>
              <span className="font-bold">{usd(sum(found))}</span>
            </p>
          )}

          {found.length ? (
            <ul className="mt-2 divide-y">
              {found.slice(0, shown).map((l) => {
                const body = (
                  <>
                    <span className="w-14 shrink-0 text-[13px] tabular-nums text-muted-foreground">{dayShort(l.date)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold [overflow-wrap:anywhere]">{l.payee}</span>
                      <span className="mt-0.5 block text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
                        {[selected ? null : l.group, l.ref, l.detail].filter(Boolean).join(", ")}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm font-bold tabular-nums">{usd(l.cents)}</span>
                  </>
                );
                return (
                  <li key={l.id}>
                    {l.href
                      ? <Link href={l.href} className="-mx-2 flex items-start gap-3 rounded-lg px-2 py-2.5 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{body}</Link>
                      : <div className="flex items-start gap-3 py-2.5">{body}</div>}
                  </li>
                );
              })}
            </ul>
          ) : <p className="mt-4 rounded-xl bg-muted/40 px-4 py-6 text-center text-sm text-muted-foreground">No payments match. Clear the search or pick a different month.</p>}
          {found.length > shown && (
            <button type="button" onClick={() => setShown((n) => n + PAGE * 2)}
              className="mt-4 h-11 w-full rounded-xl border text-sm font-semibold hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Show more ({(found.length - shown).toLocaleString("en-US")} left)
            </button>
          )}
        </section>
      </div>
    </div>
  );
}
