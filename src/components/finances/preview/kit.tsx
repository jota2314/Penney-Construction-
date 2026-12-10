import Link from "next/link";
import type { ReactNode } from "react";

/** Small building blocks for the Finances design preview. Server-rendered, no client code. */

export const usd = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });

export const usd0 = (cents: number) =>
  Math.round(cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export function short(cents: number) {
  const dollars = Math.abs(cents) / 100;
  const sign = cents < 0 ? "−" : "";
  if (dollars >= 1_000_000) return `${sign}$${(dollars / 1_000_000).toFixed(2)}M`;
  if (dollars >= 10_000) return `${sign}$${Math.round(dollars / 1000)}k`;
  if (dollars >= 1000) return `${sign}$${(dollars / 1000).toFixed(1)}k`;
  return `${sign}$${Math.round(dollars)}`;
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthName = (key: string) => MON[Number(key.slice(5, 7)) - 1] ?? key;
export const day = (date: string) => {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return `${MON[m - 1]} ${d}${y ? `, ${y}` : ""}`;
};
export const dayShort = (date: string) => {
  const [, m, d] = date.slice(0, 10).split("-").map(Number);
  return `${MON[m - 1]} ${d}`;
};

export const IN = "text-emerald-600 dark:text-emerald-400";
export const BAD = "text-red-600 dark:text-red-400";
export const WARN = "text-amber-700 dark:text-amber-400";

export function Figure({ label, value, note, tone = "", size = "md" }: {
  label: string; value: string; note?: ReactNode; tone?: string; size?: "md" | "lg";
}) {
  return (
    <div className="min-w-0">
      <p className="text-[13px] text-muted-foreground">{label}</p>
      <p className={`mt-1 font-bold tabular-nums tracking-tight [overflow-wrap:anywhere] ${size === "lg" ? "text-3xl sm:text-[2.6rem] sm:leading-none" : "text-2xl"} ${tone}`}>
        {value}
      </p>
      {note && <p className="mt-1.5 text-[13px] leading-snug text-muted-foreground">{note}</p>}
    </div>
  );
}

export function Panel({ title, note, action, children, className = "" }: {
  title: string; note?: ReactNode; action?: { label: string; href: string }; children: ReactNode; className?: string;
}) {
  return (
    <section className={`min-w-0 rounded-2xl border bg-card ${className}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 pt-5 sm:px-6">
        <div className="min-w-0">
          <h2 className="text-lg font-bold tracking-tight">{title}</h2>
          {note && <p className="mt-0.5 text-[13px] text-muted-foreground">{note}</p>}
        </div>
        {action && (
          <Link href={action.href} className="shrink-0 text-[13px] font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {action.label}
          </Link>
        )}
      </div>
      <div className="px-5 pb-5 pt-4 sm:px-6 sm:pb-6">{children}</div>
    </section>
  );
}

export function Chip({ children, tone = "neutral" }: { children: ReactNode; tone?: "good" | "warn" | "bad" | "neutral" }) {
  const tones = {
    good: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
    warn: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
    bad: "bg-red-500/12 text-red-700 dark:text-red-300",
    neutral: "bg-muted text-muted-foreground",
  } as const;
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${tones[tone]}`}>{children}</span>;
}

/** A horizontal meter. `value` and `max` share a unit; over 100% is clamped and tinted. */
export function Meter({ value, max, tone = "bg-foreground/70", label }: { value: number; max: number; tone?: string; label: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div role="img" aria-label={label} className="h-2 w-full overflow-hidden rounded-full bg-muted">
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-muted/40 px-4 py-6 text-sm text-muted-foreground">{children}</p>;
}

export function RowLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="-mx-2 flex items-center justify-between gap-4 rounded-lg px-2 py-3 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </Link>
  );
}

/** Second-level switch inside one view. Plain links, so the choice survives a refresh. */
export function Tabs({ tabs, current, label }: { tabs: { key: string; label: string; href: string; count?: string }[]; current: string; label: string }) {
  return (
    <nav aria-label={label} className="flex max-w-full gap-6 overflow-x-auto border-b [scrollbar-width:none]">
      {tabs.map((t) => {
        const active = t.key === current;
        return (
          <Link key={t.key} href={t.href} scroll={false} aria-current={active ? "page" : undefined}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 pb-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              active ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
            {t.label}{t.count && <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">{t.count}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
