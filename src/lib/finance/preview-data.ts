import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { financialRows, loadLaborLedger } from "@/lib/crew/load-labor-ledger";
import { buildCashStatement, isReturnedDeposit, outflowGroup, toCents } from "./cash-statement";
import { classifyOverheadBill } from "./overhead-allocation";
import { getOverheadReport } from "./overhead";
import { buildExpenseView, type ExpenseRecord } from "./expense-model";
import { classifyPayment } from "./payment-classification";
import { TRACK_LINES, trackLine, trackMonth, type TrackBill } from "./month-tracker";
import { buildProfitMonths } from "./profit-loss";
import type { OpenBill } from "./open-bills";

/**
 * Bank year for the Finances design preview (/finances/preview).
 *
 * Read-only. Uses the same bank import, receipts and paid bills as the Cash
 * flow tab and the same buildCashStatement() rules, then adds two views the
 * current page does not show: how each month's recorded receipts compare with
 * the bank's deposits, and how many imported lines have no linked record yet.
 */

const RECONCILED = new Set(["matched", "partial", "no_invoice_expected", "reconciled"]);

const SOURCES = [
  { key: "eastern_deposit", label: "Deposits" },
  { key: "eastern_check", label: "Checks" },
  { key: "eastern_ach", label: "ACH and transfers" },
  { key: "capone", label: "Capital One card" },
] as const;

export const getBankYear = cache(async () => {
  const db = await createClient();
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const start = `${today.slice(0, 4)}-01-01`;

  const [bank, receipts] = await Promise.all([
    financialRows((from, to) => db.from("bank_transactions")
      .select("id, source, txn_date, amount, direction, description, category_key, match_status, vendor_name, check_number")
      .gte("txn_date", start).lte("txn_date", today)
      .order("id").range(from, to)),
    financialRows((from, to) => db.from("payments_received")
      .select("id, received_date, amount").gte("received_date", start).lte("received_date", today)
      .order("id").range(from, to)),
  ]);
  const through = bank
    .filter((r) => String(r.source).startsWith("eastern"))
    .reduce<string | null>((max, r) => (max === null || r.txn_date > max ? r.txn_date : max), null);
  const billsFrom = through ?? start;
  const bills = await financialRows((from, to) => db.from("invoices")
    .select("id, vendor_name, invoice_date, paid_date, amount, paid_amount, payment_status, payment_method, duplicate_of_id")
    .is("duplicate_of_id", null).eq("payment_status", "paid")
    .or(`paid_date.gte.${billsFrom},and(paid_date.is.null,invoice_date.gte.${billsFrom})`)
    .order("id").range(from, to));

  const statement = buildCashStatement({ bank, receipts, bills, today });

  const unmatched = SOURCES.map((source) => {
    const rows = bank.filter((r) => r.source === source.key);
    const open = rows.filter((r) => !RECONCILED.has(r.match_status ?? ""));
    return {
      ...source,
      lines: rows.length,
      open: open.length,
      openCents: open.reduce((sum, r) => sum + Math.abs(toCents(r.amount) ?? 0), 0),
    };
  });

  const tieOut = statement.months
    .filter((m) => !m.provisional && m.bankCount > 0)
    // Bank side is deposits less returned (bounced) checks: a bounced check is
    // a negative receipt in the app, so it has to come off the bank side too.
    .map((m) => ({ key: m.key, bank: m.cashIn, app: m.recordedReceipts, diff: m.recordedReceipts - m.cashIn }));

  // Every checking debit that counts as cash out, one row each, for the year explorer.
  const seen = new Set<string>();
  const outLines: ExplorerLine[] = [];
  for (const r of bank) {
    if (!String(r.source).startsWith("eastern") || r.direction !== "debit" || seen.has(r.id)) continue;
    seen.add(r.id);
    const row = { ...r, source: String(r.source) };
    if (isReturnedDeposit(row)) continue;
    const check = r.check_number ? String(r.check_number) : null;
    outLines.push({
      id: r.id, date: r.txn_date, group: outflowGroup(row), cents: Math.abs(toCents(r.amount) ?? 0),
      payee: (r.vendor_name || (check ? "Check, payee not on the statement" : r.description) || "Bank payment").trim(),
      ref: check ? `Check ${check}` : null, detail: r.vendor_name || check ? r.description ?? null : null, href: null,
    });
  }

  return { today, statement, unmatched, tieOut, outLines };
});

/** Months that have been locked in accounting_periods. Empty when none are. */
export const getLockedMonths = cache(async () => {
  const db = await createClient();
  const { data, error } = await db.from("accounting_periods").select("month, status, locked_at");
  if (error) throw new Error("Month locks could not load.");
  return (data ?? []).filter((p) => p.locked_at && p.status !== "open").map((p) => String(p.month).slice(0, 7));
});

/* ------------------------------------------------------------------------
 * Ledgers and live spending for the preview. Still read-only.
 * ---------------------------------------------------------------------- */

export type LedgerTone = "good" | "warn" | "bad" | "neutral";
/** One searchable row. `text` is the lowercased haystack the search box reads. */
export type LedgerRow = {
  id: string;
  date: string | null;
  name: string;
  detail: string;
  ref: string | null;
  cents: number | null;
  openCents: number | null;
  tag: string;
  /** The amount split by tag, so a breakdown adds up to the penny. */
  parts: { tag: string; cents: number }[];
  status: string;
  tone: LedgerTone;
  note: string | null;
  href: string | null;
  text: string;
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const FULL = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Everything a person might type to find a row: names, numbers, both date styles, both money styles. */
function haystack(parts: (string | null | undefined)[], cents: (number | null)[], dates: (string | null)[]) {
  const out: string[] = parts.filter((p): p is string => !!p);
  for (const c of cents) {
    if (c === null) continue;
    const dollars = Math.abs(c) / 100;
    out.push(dollars.toFixed(2), String(Math.round(dollars)), dollars.toLocaleString("en-US", { minimumFractionDigits: 2 }));
  }
  for (const d of dates) {
    if (!d) continue;
    const [y, m, dd] = d.slice(0, 10).split("-").map(Number);
    if (!y || !m || !dd) continue;
    out.push(d.slice(0, 10), `${m}/${dd}/${y}`, `${m}/${dd}`, `${MONTHS[m - 1]} ${dd}`, `${FULL[m - 1]} ${dd}`, `${FULL[m - 1]} ${y}`);
  }
  return out.join(" ").toLowerCase().replace(/[$,]/g, "");
}

const todayET = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());
const one = <T,>(v: unknown): T | null => (Array.isArray(v) ? ((v[0] as T) ?? null) : ((v as T) ?? null));
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Monday of the week holding `iso`. */
export const weekStart = (iso: string) => addDays(iso, -((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7));

/** Every bill dated this year, the same query and grouping as the Expenses tab. */
const getYearBills = cache(async () => {
  const db = await createClient();
  const today = todayET();
  const year = today.slice(0, 4);
  const start = `${year}-01-01`, end = `${year}-12-31`;
  const records = await financialRows((from, to) => db.from("invoices")
    .select("id, vendor_name, vendor_type, trade, description, invoice_number, amount, paid_amount, invoice_date, payment_status, payment_method, project_id, split_group_id, estimate_line_item_id, source, review_status, is_capex, projects(name, project_number, is_overhead), estimate_line_items(description)")
    .is("duplicate_of_id", null)
    .or(`and(invoice_date.gte.${start},invoice_date.lte.${end}),invoice_date.is.null`)
    .order("invoice_date", { ascending: false, nullsFirst: false }).order("id").range(from, to));
  return { today, start, end, records: records as ExpenseRecord[] };
});

export const getExpenseLedger = cache(async () => {
  const { today, start, end, records } = await getYearBills();
  const view = buildExpenseView(records, { start, end });
  const rows: LedgerRow[] = view.groups.map((g) => {
    const credit = g.amountCents !== null && g.amountCents < 0;
    const issue = g.allocations.some((a) => a.paymentIssue) || g.openCents === null;
    const status = credit ? "Credit" : issue ? "Payment review" : g.openCents === 0 ? "Paid" : (g.paidCents ?? 0) > 0 ? "Part paid" : "Open";
    const tone: LedgerTone = credit || status === "Paid" ? "good" : status === "Payment review" ? "warn" : status === "Open" ? "neutral" : "warn";
    const lines = [...new Set(g.allocations.map((a) => one<{ description: string | null }>(a.record.estimate_line_items)?.description).filter(Boolean))] as string[];
    const descriptions = [...new Set(g.allocations.map((a) => a.record.description).filter(Boolean))] as string[];
    const numbers = [...new Set(g.allocations.map((a) => one<{ project_number: string | null }>(a.record.projects)?.project_number).filter(Boolean))] as string[];
    const tag = g.categories.map((c) => c.label).join(", ") || "Uncategorized";
    return {
      id: g.id, date: g.date, name: g.vendor,
      detail: g.projects.join(", "),
      ref: g.reference, cents: g.amountCents, openCents: credit ? 0 : g.openCents,
      tag, status, tone,
      parts: g.categories.map((c) => ({ tag: c.label, cents: g.allocations.filter((a) => a.category.key === c.key).reduce((sum, a) => sum + (a.amountCents ?? 0), 0) })),
      note: g.reasons.length ? g.reasons.join("; ") : descriptions[0] ?? lines[0] ?? null,
      href: `/spent/${g.id}`,
      text: haystack(
        [g.vendor, g.reference, tag, status, ...g.projects, ...numbers, ...lines, ...descriptions,
          ...g.allocations.map((a) => a.record.payment_method), ...g.allocations.map((a) => a.record.trade), g.reasons.length ? "needs review" : ""],
        [g.amountCents, g.openCents, ...g.allocations.map((a) => a.amountCents)], [g.date]),
    };
  });
  return { today, rows, summary: view.summary, undated: view.undatedCount };
});

export const getIncomeLedger = cache(async () => {
  const db = await createClient();
  const today = todayET();
  const start = `${today.slice(0, 4)}-01-01`;
  const data = await financialRows((from, to) => db.from("payments_received")
    .select("id, project_id, payment_type, description, amount, received_date, method, reference_number, payer_name, source, change_order_id, client_invoice_id, projects(name, project_number)")
    .gte("received_date", start)
    .order("received_date", { ascending: false }).order("id").range(from, to));
  const LABEL = { deposit: "Deposit", progress: "Progress", final: "Final", change_order: "Change order" } as const;
  const rows: LedgerRow[] = data.map((r) => {
    const project = one<{ name: string | null; project_number: string | null }>(r.projects);
    const cents = toCents(r.amount);
    const tag = LABEL[classifyPayment(r)];
    const linked = !!r.client_invoice_id;
    const method = r.method ? String(r.method).replaceAll("_", " ") : null;
    return {
      id: r.id, date: r.received_date, name: project?.name || r.payer_name || "No job",
      detail: [project?.project_number, r.payer_name && r.payer_name !== project?.name ? r.payer_name : null].filter(Boolean).join(", "),
      ref: r.reference_number, cents, openCents: null, tag, parts: [{ tag, cents: cents ?? 0 }],
      status: linked ? "Tied to an invoice" : "No invoice linked", tone: linked ? "good" : "neutral",
      note: [method, r.description].filter(Boolean).join(", ") || null,
      href: r.project_id ? `/projects/${r.project_id}?tab=finances` : null,
      text: haystack([project?.name, project?.project_number, r.payer_name, r.reference_number, tag, method, r.description, r.source, linked ? "invoice" : "no invoice"], [cents], [r.received_date]),
    };
  });
  return { today, rows };
});

/** Open bills (ready and in review) as searchable rows. */
export function billLedger(bills: OpenBill[], review: OpenBill[]): LedgerRow[] {
  const row = (b: OpenBill, inReview: boolean): LedgerRow => {
    const cents = Math.round(b.amount * 100);
    const late = (b.overdueDays ?? 0) > 0;
    const status = inReview ? "In review" : late ? "Past due" : b.approved ? "Approved to pay" : "Needs approval";
    return {
      id: b.id, date: b.dueDate, name: b.vendor, detail: b.projects.join(", "), ref: b.reference,
      cents, openCents: cents, tag: b.approved ? "Approved" : "Not approved", parts: [{ tag: b.approved ? "Approved" : "Not approved", cents }],
      status, tone: inReview ? "warn" : late ? "bad" : b.approved ? "good" : "warn",
      note: inReview ? b.reasons.join("; ") : late ? `${b.overdueDays} days past the due date` : null,
      href: `/spent/${b.id}`,
      text: haystack([b.vendor, b.reference, status, b.approved ? "approved" : "not approved", ...b.projects, ...b.reasons], [cents], [b.dueDate]),
    };
  };
  return [...bills.map((b) => row(b, false)), ...review.map((b) => row(b, true))];
}

/**
 * What the company is spending right now: bills by bill date plus crew wages
 * from the clock, for today, this week and this month. Same rules as the
 * month tracker on the Cash flow tab.
 */
export const getSpendingNow = cache(async () => {
  const db = await createClient();
  const [{ today, records }, labor] = await Promise.all([getYearBills(), loadLaborLedger(db)]);
  const bills: (TrackBill & { id: string })[] = records.map((b) => ({
    id: b.id, vendor_name: b.vendor_name, vendor_type: b.vendor_type, trade: b.trade, description: b.description,
    invoice_date: b.invoice_date, amount: b.amount, paid_amount: b.paid_amount,
    payment_status: b.payment_status, payment_method: b.payment_method,
    is_overhead: one<{ is_overhead: boolean | null }>(b.projects)?.is_overhead ?? null,
    line_text: one<{ description: string | null }>(b.estimate_line_items)?.description ?? null,
  }));
  const shifts = labor.rows.map((r) => ({ date: r.date, open: r.open, paidMinutes: r.paidMinutes, wageCents: r.wageCents, rate: r.rate }));
  const monthKey = today.slice(0, 7);
  const lastMonthKey = addDays(`${monthKey}-01`, -1).slice(0, 7);
  const input = { bills, shifts, receipts: [] };
  const month = trackMonth(monthKey, input);
  const lastMonth = trackMonth(lastMonthKey, input);

  // Per-day totals: bills that count as a cost, plus closed crew shifts.
  const billsByDay = new Map<string, number>(), wagesByDay = new Map<string, number>(), hoursByDay = new Map<string, number>();
  for (const b of bills) {
    if (!b.invoice_date || (b.payment_method ?? "").toLowerCase() === "internal" || !trackLine(b)) continue;
    const cents = toCents(b.amount) ?? 0;
    billsByDay.set(b.invoice_date, (billsByDay.get(b.invoice_date) ?? 0) + cents);
  }
  let onClock = 0;
  for (const s of shifts) {
    if (s.open) { if (s.date === today) onClock++; continue; }
    wagesByDay.set(s.date, (wagesByDay.get(s.date) ?? 0) + s.wageCents);
    hoursByDay.set(s.date, (hoursByDay.get(s.date) ?? 0) + Math.max(0, s.paidMinutes) / 60);
  }
  const span = (from: string, to: string) => {
    let billCents = 0, wageCents = 0, hours = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) {
      billCents += billsByDay.get(d) ?? 0; wageCents += wagesByDay.get(d) ?? 0; hours += hoursByDay.get(d) ?? 0;
    }
    return { from, to, bills: billCents, wages: wageCents, total: billCents + wageCents, hours: Math.round(hours * 10) / 10 };
  };
  const wk = weekStart(today);
  const days = Array.from({ length: 14 }, (_, i) => {
    const d = addDays(today, i - 13);
    return { day: d, bills: billsByDay.get(d) ?? 0, wages: wagesByDay.get(d) ?? 0 };
  });
  // Last month through the same day of the month, for a fair comparison.
  const sameDayLastMonth = `${lastMonthKey}-${today.slice(8, 10)}`;
  const weeks = Array.from({ length: 6 }, (_, i) => {
    const from = addDays(wk, -7 * (5 - i));
    return span(from, addDays(from, 6));
  });
  return {
    today, onClock,
    day: span(today, today),
    week: span(wk, today),
    lastWeek: span(addDays(wk, -7), addDays(wk, -1)),
    month, lastMonth,
    monthToDate: span(`${monthKey}-01`, today),
    lastMonthToDate: span(`${lastMonthKey}-01`, sameDayLastMonth),
    lines: TRACK_LINES.map((l) => ({ key: l.key, label: l.label, cents: month.lines[l.key], last: lastMonth.lines[l.key] })).filter((l) => l.cents || l.last),
    days, weeks,
  };
});

/* ------------------------------------------------------------------------
 * Year explorer: one row per bank payment and per overhead bill.
 * ---------------------------------------------------------------------- */

export type ExplorerLine = {
  id: string; date: string; group: string; cents: number;
  payee: string; ref: string | null; detail: string | null; href: string | null;
};

/**
 * Overhead as rows. Same rules as getOverheadReport(): bills on an overhead
 * job, minus capital purchases, ADP rows and internal labor, plus the office
 * share of ADP payroll and its fees from the monthly split.
 */
export const getOverheadDetail = cache(async () => {
  const db = await createClient();
  const today = todayET();
  const year = Number(today.slice(0, 4));
  const from = `${year}-01-01`, to = `${year + 1}-01-01`;
  const [report, projects, splits] = await Promise.all([
    getOverheadReport(year),
    financialRows((f, t) => db.from("projects").select("id").eq("is_overhead", true).order("id").range(f, t)),
    financialRows((f, t) => db.from("payroll_month_splits").select("month, office_burdened, fees")
      .gte("month", from).lt("month", to).order("month").range(f, t)),
  ]);
  const ids = projects.map((p) => p.id);
  const bills = ids.length ? await financialRows((f, t) => db.from("invoices")
    .select("id, invoice_date, amount, vendor_name, description, invoice_number, is_capex, payment_method, estimate_line_items(description)")
    .is("duplicate_of_id", null).in("project_id", ids).gte("invoice_date", from).lt("invoice_date", to)
    .order("id").range(f, t)) : [];
  const lines: ExplorerLine[] = [];
  let capex = 0;
  for (const r of bills) {
    if (!r.invoice_date) continue;
    const kind = classifyOverheadBill(r);
    const cents = toCents(r.amount) ?? 0;
    if (kind === "capex") { capex += cents; continue; }
    if (kind === "excluded" || kind === "duplicate") continue;
    lines.push({
      id: r.id, date: r.invoice_date, cents,
      group: one<{ description: string | null }>(r.estimate_line_items)?.description ?? "Uncategorized",
      payee: r.vendor_name || "Unknown vendor", ref: r.invoice_number ? `#${r.invoice_number}` : null,
      detail: r.description ?? null, href: `/spent/${r.id}`,
    });
  }
  for (const s of splits) {
    const month = String(s.month).slice(0, 7);
    const office = toCents(s.office_burdened) ?? 0, fees = toCents(s.fees) ?? 0;
    if (office) lines.push({ id: `office:${month}`, date: `${month}-01`, cents: office, group: "Office payroll (ADP)", payee: "ADP, office share of payroll", ref: null, detail: "From the monthly office and field payroll split", href: null });
    if (fees) lines.push({ id: `fees:${month}`, date: `${month}-01`, cents: fees, group: "Payroll fees", payee: "ADP fees", ref: null, detail: "From the monthly payroll split", href: null });
  }
  return {
    today, lines, capex,
    payrollThrough: report.payrollThrough,
    revenue: report.months.map((m) => ({ key: m.month.slice(0, 7), cents: toCents(m.revenue) ?? 0 })),
  };
});

/**
 * Monthly profit and loss for Home: the last 12 months, never before January
 * 2026 (earlier books are not complete). It rolls across the new year, so
 * December stays on screen in January.
 */
export const getProfitMonths = cache(async () => {
  const db = await createClient();
  const today = todayET();
  const [year, month] = today.split("-").map(Number);
  const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(year, month - 12 + i, 1)).toISOString().slice(0, 7))
    .filter((m) => m >= "2026-01");
  const start = `${months[0]}-01`;
  const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const [bills, receipts, splits] = await Promise.all([
    financialRows((from, to) => db.from("invoices")
      .select("id, vendor_name, vendor_type, trade, description, invoice_date, amount, paid_amount, payment_status, payment_method, project_id, is_capex, projects(is_overhead), estimate_line_items(description)")
      .is("duplicate_of_id", null).gte("invoice_date", start).lte("invoice_date", end).order("id").range(from, to)),
    financialRows((from, to) => db.from("payments_received").select("id, received_date, amount")
      .gte("received_date", start).lte("received_date", end).order("id").range(from, to)),
    financialRows((from, to) => db.from("payroll_month_splits").select("month, office_burdened, field_burdened, fees")
      .order("month").range(from, to)),
  ]);
  return buildProfitMonths({
    months, today, receipts, splits,
    bills: bills.map((b) => ({
      ...b,
      is_overhead: one<{ is_overhead: boolean | null }>(b.projects)?.is_overhead ?? null,
      line_text: one<{ description: string | null }>(b.estimate_line_items)?.description ?? null,
    })),
  });
});
