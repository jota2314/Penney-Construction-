"use client";

import { useState } from "react";
import type { ProfitLine, ProfitMonth } from "@/lib/finance/profit-loss";
import { BAD, IN, WARN, monthName, short, usd, usd0 } from "./kit";

/**
 * Home's profit and loss. Pick a month on the chart; the statement under it
 * adds up line by line to the profit or loss at the bottom.
 */

const FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const fullName = (key: string) => `${FULL[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const signed = (cents: number, format: (c: number) => string) => `${cents < 0 ? "−" : ""}${format(Math.abs(cents))}`;
const TOP = 5;

/** The five biggest lines, with the rest in one row so the section still adds up. */
function trimmed(lines: ProfitLine[], rest: string) {
  if (lines.length <= TOP + 1) return lines;
  return [...lines.slice(0, TOP), { label: rest, cents: lines.slice(TOP).reduce((s, l) => s + l.cents, 0) }];
}

function Row({ label, cents, strong, minus, tone = "" }: { label: string; cents: number; strong?: boolean; minus?: boolean; tone?: string }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 text-sm ${strong ? "border-t py-2.5 font-bold" : "py-1.5 text-muted-foreground"}`}>
      <dt className="min-w-0">{label}</dt>
      <dd className={`shrink-0 tabular-nums ${strong ? tone : "text-foreground"}`}>{signed(minus ? -cents : cents, usd)}</dd>
    </div>
  );
}

export function MonthProfit({ months, bankNet }: { months: ProfitMonth[]; bankNet: Record<string, number> }) {
  const last = months.length - 1;
  // A month only days old has nothing to say yet, so open on the one before it.
  const [picked, setPicked] = useState(() => (last > 0 && months[last].moneyIn === 0 ? last - 1 : last));
  const m = months[picked];
  if (!m) return null;

  const top = Math.max(1, ...months.map((x) => x.net)), low = Math.max(0, ...months.map((x) => -x.net));
  const zero = (top / (top + low)) * 100;
  const closed = months.filter((x) => !x.inProgress);
  const closedNet = closed.reduce((s, x) => s + x.net, 0);
  const loss = m.net < 0;
  const bank = bankNet[m.key];

  return (
    <section aria-labelledby="month-profit" className="rounded-2xl border bg-card p-5 sm:p-7">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-12">
        <div className="min-w-0">
          <div aria-live="polite">
            <h2 id="month-profit" className="text-[13px] text-muted-foreground">
              {fullName(m.key)}{m.inProgress ? " so far" : ""}, {m.inProgress ? (loss ? "losing" : "making") : loss ? "lost" : "made"}{m.payroll === "estimated" ? " about" : ""}
            </h2>
            <p className={`mt-1 text-4xl font-bold tabular-nums tracking-tight sm:text-5xl ${loss ? BAD : IN}`}>
              {(m.payroll === "estimated" ? usd0 : usd)(Math.abs(m.net))}
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              {m.moneyIn > 0 ? `${Math.abs((m.net / m.moneyIn) * 100).toFixed(1)}% ${loss ? "lost on" : "kept from"} ${usd0(m.moneyIn)} collected` : "Nothing collected this month"}
            </p>
          </div>

          <div className="mt-7">
            <div role="group" aria-label="Pick a month" className="grid gap-x-0.5 sm:gap-x-1" style={{ gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))` }}>
              {months.map((x, i) => {
                const height = (Math.abs(x.net) / (top + low)) * 100;
                return (
                  <button key={x.key} type="button" onClick={() => setPicked(i)} aria-pressed={i === picked}
                    aria-label={`${fullName(x.key)}: ${x.net < 0 ? "lost" : "made"} ${usd0(Math.abs(x.net))}${x.payroll === "estimated" ? ", payroll estimated" : ""}`}
                    className={`min-w-0 rounded-lg px-0.5 pb-2 pt-3 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${i === picked ? "bg-muted" : "hover:bg-muted/50"}`}>
                    <span className="relative block h-36">
                      <span className="absolute inset-x-0 border-t border-foreground/25" style={{ top: `${zero}%` }} />
                      <span className={`absolute left-1/2 w-3/5 max-w-8 -translate-x-1/2 ${x.net < 0 ? "rounded-b bg-red-500" : "rounded-t bg-emerald-500"} ${x.payroll === "estimated" ? "opacity-60" : ""}`}
                        style={x.net < 0 ? { top: `${zero}%`, height: `${height}%` } : { bottom: `${100 - zero}%`, height: `${height}%` }} />
                    </span>
                    <span className="mt-2 block text-[11px] font-semibold sm:text-xs">{monthName(x.key)}</span>
                    <span className={`hidden text-[11px] tabular-nums sm:block ${x.net < 0 ? BAD : "text-muted-foreground"}`}>{short(x.net)}</span>
                  </button>
                );
              })}
            </div>
          </div>
          {closed.length > 1 && (
            <p className="mt-4 text-sm">
              <span className="text-muted-foreground">{monthName(closed[0].key)} through {monthName(closed[closed.length - 1].key)}, all together: </span>
              <span className={`font-bold tabular-nums ${closedNet < 0 ? BAD : IN}`}>{signed(closedNet, usd0)}</span>
            </p>
          )}
        </div>

        <div className="min-w-0">
          <dl>
            <Row label="Money in" cents={m.moneyIn} strong />
            {trimmed(m.jobLines, "Everything else on jobs").map((l) => <Row key={l.label} label={l.label} cents={l.cents} minus />)}
            <Row label="Left after job costs" cents={m.gross} strong tone={m.gross < 0 ? BAD : ""} />
            {trimmed(m.overheadLines, "Everything else in overhead").map((l) => <Row key={l.label} label={l.label} cents={l.cents} minus />)}
            <Row label={loss ? "Loss" : "Profit"} cents={m.net} strong tone={loss ? BAD : IN} />
          </dl>
          <div className="mt-3 space-y-1.5 text-[13px] leading-relaxed text-muted-foreground">
            {m.payroll === "estimated" && (
              <p className={WARN}>Payroll ({usd0(m.payrollCents)}) is an estimate from {fullName(m.payrollFrom!)}&rsquo;s average payday. The real number replaces it when the ADP report is loaded.</p>
            )}
            {m.payroll === "missing" && <p className={WARN}>No payroll is loaded for this month, so the real profit is lower.</p>}
            {m.bigPurchases > 0 && <p>{usd0(m.bigPurchases)} of vehicles or equipment was also bought. It is not in the profit.</p>}
            {bank !== undefined && <p>The bank account went {bank < 0 ? "down" : "up"} {usd0(Math.abs(bank))} that month. The bank counts checks when they clear, and it includes vehicles and equipment.</p>}
            <p>Money in counts the day it is received. Bills count on the bill date, paid or not.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
