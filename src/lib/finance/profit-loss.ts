// Monthly profit and loss: what clients paid, minus what the jobs cost, minus
// what the office costs.
//
//  - Money in counts on the day it was received.
//  - Bills count on their bill date, paid or not. Card purchases count when
//    bought, so the later card payoff is never counted again.
//  - Payroll is the real ADP cost, split into field (job cost) and office
//    (overhead) in payroll_month_splits. Labor rows typed onto jobs and ADP
//    rows booked as bills are the same pay, so they are skipped.
//  - A month whose ADP report is not in yet uses the last reported month's
//    average payday, times the Wednesdays so far, and is flagged as an estimate.
//  - Overhead follows classifyOverheadBill(): vans and equipment are reported
//    beside the profit, not inside it.
//
// Pure module. All amounts are integer cents.

import { toCents } from "./cash-statement";
import { trackLine, type TrackBill } from "./month-tracker";
import { classifyOverheadBill } from "./overhead-allocation";
import { spendCategoryFor } from "./spend-category";

export type ProfitBill = TrackBill & { project_id: string | null; is_capex: boolean | null };
export type ProfitReceipt = { received_date: string | null; amount: number | string | null };
export type ProfitSplit = { month: string; office_burdened: number | string | null; field_burdened: number | string | null; fees: number | string | null };
export type ProfitLine = { label: string; cents: number };

export type ProfitMonth = {
  /** YYYY-MM */
  key: string;
  moneyIn: number;
  jobLines: ProfitLine[];
  jobCosts: number;
  /** moneyIn − jobCosts */
  gross: number;
  overheadLines: ProfitLine[];
  overhead: number;
  /** gross − overhead. Negative is a loss. */
  net: number;
  /** Vans and equipment: money spent, not part of the profit. */
  bigPurchases: number;
  payroll: "reported" | "estimated" | "missing";
  /** The month an estimate is based on. */
  payrollFrom: string | null;
  /** Total payroll inside the numbers, field plus office. */
  payrollCents: number;
  inProgress: boolean;
};

const JOB_GROUPS: Record<string, string> = {
  subs: "Subcontractors", materials: "Materials and tools", tools: "Materials and tools",
  site: "Dumpsters and site costs", permits: "Permits and licenses", licenses: "Permits and licenses",
};

/** Paying the card is not a cost: each purchase on it is already a bill. */
const isCardPayoff = (b: ProfitBill) => !b.project_id && /^(capital one|american express|amex)\b/i.test((b.vendor_name ?? "").trim());

/** Paydays (Wednesdays) in a month, up to and including `through`. */
export function paydays(month: string, through: string) {
  let count = 0;
  for (const d = new Date(`${month}-01T12:00:00Z`); d.toISOString().slice(0, 7) === month; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() === 3 && d.toISOString().slice(0, 10) <= through) count++;
  }
  return count;
}

const sum = (lines: ProfitLine[]) => lines.reduce((s, l) => s + l.cents, 0);
const sorted = (totals: Map<string, number>) =>
  [...totals].map(([label, cents]) => ({ label, cents })).filter((l) => l.cents).sort((a, b) => b.cents - a.cents);

export function buildProfitMonths(input: {
  months: string[]; today: string; bills: ProfitBill[]; receipts: ProfitReceipt[]; splits: ProfitSplit[];
}): ProfitMonth[] {
  const splits = new Map(input.splits.map((s) => [String(s.month).slice(0, 7), {
    office: (toCents(s.office_burdened) ?? 0) + (toCents(s.fees) ?? 0), field: toCents(s.field_burdened) ?? 0,
  }]));
  const reported = [...splits.keys()].sort();

  return input.months.map((key) => {
    const job = new Map<string, number>(), office = new Map<string, number>();
    const add = (to: Map<string, number>, label: string, cents: number) => to.set(label, (to.get(label) ?? 0) + cents);
    let bigPurchases = 0;

    let pay = splits.get(key) ?? null;
    let payroll: ProfitMonth["payroll"] = pay ? "reported" : "missing";
    let payrollFrom: string | null = null;
    if (!pay) {
      const base = reported.filter((m) => m < key).at(-1);
      if (base) {
        const share = paydays(key, input.today) / paydays(base, `${base}-31`);
        const from = splits.get(base)!;
        pay = { office: Math.round(from.office * share), field: Math.round(from.field * share) };
        payroll = "estimated";
        payrollFrom = base;
      }
    }
    if (pay) { add(job, "Field crew payroll", pay.field); add(office, "Office payroll", pay.office); }

    for (const b of input.bills) {
      if (b.invoice_date?.slice(0, 7) !== key || b.duplicate_of_id || isCardPayoff(b)) continue;
      const cents = toCents(b.amount) ?? 0;
      if (b.is_overhead) {
        const kind = classifyOverheadBill({ ...b, estimate_line_items: { description: b.line_text ?? null } });
        if (kind === "capex") bigPurchases += cents;
        else if (kind === "office_payroll") add(office, "Office payroll", cents);
        else if (kind === "running_cost") add(office, b.line_text?.trim() || "Uncategorized", cents);
        continue;
      }
      if ((b.payment_method ?? "").toLowerCase() === "internal" || !trackLine(b)) continue;
      if (b.is_capex) { bigPurchases += cents; continue; }
      const category = spendCategoryFor({
        vendorName: b.vendor_name, vendorType: b.vendor_type ?? null, trade: b.trade ?? null,
        description: b.description ?? null, lineItemText: b.line_text ?? null, isOverhead: false,
      }).key;
      add(job, JOB_GROUPS[category] ?? "Other job costs", cents);
    }

    const moneyIn = input.receipts.reduce((s, r) => s + (r.received_date?.slice(0, 7) === key ? toCents(r.amount) ?? 0 : 0), 0);
    const jobLines = sorted(job), overheadLines = sorted(office);
    const jobCosts = sum(jobLines), overhead = sum(overheadLines);
    return {
      key, moneyIn, jobLines, jobCosts, gross: moneyIn - jobCosts, overheadLines, overhead,
      net: moneyIn - jobCosts - overhead, bigPurchases, payroll, payrollFrom,
      payrollCents: pay ? pay.field + pay.office : 0, inProgress: key === input.today.slice(0, 7),
    };
  });
}
