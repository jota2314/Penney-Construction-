import { createClient } from "@/lib/supabase/server";
import { financialRows as fetchAllRows } from "@/lib/crew/load-labor-ledger";
import { getUser } from "@/lib/auth/get-user";
import { canSeeBoardMoney } from "@/lib/auth/role-access";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import { calculateOverheadAllocation, classifyOverheadBill, overheadReceiptMonth, type OverheadAllocation, type OverheadReceiptSource, type OverheadPayrollSource, type OverheadBillSource, type OverheadProjectSource } from "./overhead-allocation";

/**
 * What overhead actually costs, month by month — the number the bid markup
 * has to recover.
 *
 * Three rules make this different from "spend on the Overhead project":
 *
 * 1. PAYROLL IS SPLIT. ADP debits are one bulk bank line per run covering the
 *    whole company, so booking them all to Overhead counts the field crew's
 *    wages twice — they are already priced into estimate line items as job
 *    cost. The office/field split lives in `payroll_month_splits`, sourced
 *    from the ADP reports and summing back to the month's ADP cash exactly.
 * 2. CAPEX IS NOT OVERHEAD. Buying a van converts cash into an asset; it is
 *    money out but not a recurring cost, so `is_capex` rows are reported
 *    separately and excluded from the rate. Their running costs (leases,
 *    fuel, repairs) stay in.
 * 3. INTERNAL LABOR ROWS ARE EXCLUDED. `payment_method='internal'` rows are
 *    job-costing placeholders, not cash — the real money is the ADP debit.
 */

export type OverheadMonth = {
  month: string;
  officePayroll: number;
  payrollFees: number;
  nonPayroll: number;
  total: number;
  capex: number;
  revenue: number;
  pctOfRevenue: number | null;
};

export type OverheadCategory = { label: string; total: number };

export type OverheadReport = {
  months: OverheadMonth[];
  categories: OverheadCategory[];
  totalOverhead: number;
  totalCapex: number;
  totalRevenue: number;
  pctOfRevenue: number | null;
  monthlyAverage: number;
  /** Latest complete month — the closest thing to a current run rate. */
  runRate: number | null;
  /** Months with an ADP split on file; anything later is payroll-blind. */
  payrollThrough: string | null;
};

const monthKey = (d: string) => d.slice(0, 7);

export async function getOverheadReport(year = 2026): Promise<OverheadReport> {
  const supabase = await createClient();
  const from = `${year}-01-01`;
  const to = `${year + 1}-01-01`;

  const [splits, overheadProjects, received] = await Promise.all([
    fetchAllRows((f,t) => supabase
      .from("payroll_month_splits")
      .select("month, office_burdened, fees")
      .gte("month", from)
      .lt("month", to)
      .order("month").range(f,t)),
    fetchAllRows((f,t) => supabase.from("projects").select("id").eq("is_overhead", true).order("id").range(f,t)),
    // Money collected = client payments, the same rows as Income and the CEO
    // "Money in". Not bank credits: those include the Capital One account,
    // where every card payoff from Eastern lands as a credit (~$470K Jan–Aug
    // 2026), and they stop at the last imported statement.
    fetchAllRows((rf, rt) =>
      supabase
        .from("payments_received")
        .select("received_date, amount")
        .gte("received_date", from)
        .lt("received_date", to)
        .order("received_date")
        .order("id")
        .range(rf, rt)
    ),
  ]);

  const overheadIds = (overheadProjects ?? []).map((p) => p.id);

  // Non-payroll overhead: everything booked to an overhead project except the
  // ADP rows (payroll comes from the split), internal labor placeholders, and
  // capital purchases.
  const rows = overheadIds.length
    ? await fetchAllRows((f,t) => supabase
        .from("invoices")
        .select("invoice_date, amount, vendor_name, is_capex, payment_method, estimate_line_items(description)")
        .is("duplicate_of_id",null)
        .in("project_id", overheadIds)
        .gte("invoice_date", from)
        .lt("invoice_date", to)
        .order("id").range(f,t))
    : [];

  const byMonth = new Map<string, OverheadMonth>();
  const ensure = (m: string): OverheadMonth => {
    let entry = byMonth.get(m);
    if (!entry) {
      entry = {
        month: m,
        officePayroll: 0,
        payrollFees: 0,
        nonPayroll: 0,
        total: 0,
        capex: 0,
        revenue: 0,
        pctOfRevenue: null,
      };
      byMonth.set(m, entry);
    }
    return entry;
  };

  for (const s of splits ?? []) {
    const entry = ensure(monthKey(s.month as string));
    entry.officePayroll = Number(s.office_burdened) || 0;
    entry.payrollFees = Number(s.fees) || 0;
  }

  const categoryTotals = new Map<string, number>();
  for (const r of rows ?? []) {
    const amount = Number(r.amount) || 0;
    if (!r.invoice_date) continue;
    const entry = ensure(monthKey(r.invoice_date as string));

    const kind = classifyOverheadBill(r);
    if (kind === "capex") {
      entry.capex += amount;
      continue;
    }
    // ADP cash is already represented by the split; internal rows aren't cash.
    if (kind === "excluded" || kind === "duplicate") continue;

    const line = Array.isArray(r.estimate_line_items)
      ? r.estimate_line_items[0]
      : r.estimate_line_items;
    const label = (line as { description?: string } | null)?.description ?? "Uncategorized";

    // Pay that didn't run through ADP still belongs with office payroll, not
    // with rent and fuel — e.g. the checks written for precon work before
    // that person moved onto ADP payroll.
    if (kind === "office_payroll") entry.officePayroll += amount;
    else entry.nonPayroll += amount;

    categoryTotals.set(label, (categoryTotals.get(label) ?? 0) + amount);
  }

  for (const p of received) {
    if (!p.received_date) continue;
    const entry = ensure(monthKey(p.received_date as string));
    entry.revenue += Number(p.amount) || 0;
  }

  const months = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  for (const m of months) {
    m.total = m.officePayroll + m.payrollFees + m.nonPayroll;
    m.pctOfRevenue = m.revenue > 0 ? (m.total / m.revenue) * 100 : null;
  }

  // Only months that carry an ADP split are complete. Later months have their
  // rent and fuel but no office pay, so folding them into the headline total
  // and rate (while their collections count in full) understates overhead —
  // the CEO card read 10.5% this way in Oct 2026 when Jan–Jul was 13.8%.
  const splitMonths = new Set((splits ?? []).map((s) => monthKey(s.month as string)));
  const complete = months.filter((m) => splitMonths.has(m.month));
  const payrollThrough = complete.length ? complete[complete.length - 1].month : null;

  const totalOverhead = complete.reduce((s, m) => s + m.total, 0);
  const totalCapex = months.reduce((s, m) => s + m.capex, 0);
  const totalRevenue = complete.reduce((s, m) => s + m.revenue, 0);

  return {
    months,
    categories: [...categoryTotals.entries()]
      .map(([label, total]) => ({ label, total }))
      .sort((a, b) => b.total - a.total),
    totalOverhead,
    totalCapex,
    totalRevenue,
    pctOfRevenue: totalRevenue > 0 ? (totalOverhead / totalRevenue) * 100 : null,
    monthlyAverage: complete.length
      ? complete.reduce((s, m) => s + m.total, 0) / complete.length
      : 0,
    runRate: complete.length ? complete[complete.length - 1].total : null,
    payrollThrough,
  };
}

// React cache only shares these reads within the current server request. There
// is no persistent/global cache: another audit request reads current sources.
const allocationOverheadProjects = cache(async (service?: SupabaseClient) => {
  const supabase = service ?? await createClient();
  return fetchAllRows<OverheadProjectSource>((f, t) => supabase.from("projects")
    .select("id,is_overhead").eq("is_overhead", true).order("id").range(f, t));
});
const allocationYearSources = cache(async (year: string, overheadIdsKey: string, service?: SupabaseClient) => {
  const supabase = service ?? await createClient();
  const overheadIds = JSON.parse(overheadIdsKey) as string[];
  const from = `${year}-01-01`, to = `${Number(year) + 1}-01-01`;
  const [companyReceipts, payroll, bills] = await Promise.all([
    fetchAllRows<OverheadReceiptSource>((f, t) => supabase.from("payments_received")
      .select("id,project_id,received_date,amount").gte("received_date", from).lt("received_date", to).order("id").range(f, t)),
    fetchAllRows<OverheadPayrollSource>((f, t) => supabase.from("payroll_month_splits")
      .select("month,office_burdened,fees,source_note").gte("month", from).lt("month", to).order("month").range(f, t)),
    // Keep excluded rows in the register so changes to their flags invalidate
    // an accepted allocation instead of hiding a newly included expense.
    overheadIds.length ? fetchAllRows<OverheadBillSource>((f, t) => supabase.from("invoices")
      .select("id,project_id,invoice_date,amount,vendor_name,is_capex,payment_method,duplicate_of_id,estimate_line_items(description)")
      .in("project_id", overheadIds).gte("invoice_date", from).lt("invoice_date", to).order("id").range(f, t)) : [],
  ]);
  return { companyReceipts, payroll, bills };
});

/** Read-only source-backed allocation. The final audit must explicitly accept
 * the monthly receipt basis; this function never sets accounting policy.
 * `service` is only for a route that already verified the caller and the job;
 * it must not return the company months to a project manager. */
export async function getJobOverheadAllocation(projectId: string, service?: SupabaseClient): Promise<OverheadAllocation> {
  if (!z.string().uuid().safeParse(projectId).success) throw new Error("Choose a valid project.");
  if (!service) {
    const user = await getUser();
    if (!user || !canSeeBoardMoney(user.profile?.role)) throw new Error("Company financial access is required to allocate overhead.");
  }
  const supabase = service ?? await createClient();
  const [project, jobReceipts, overheadProjects] = await Promise.all([
    supabase.from("projects").select("id").eq("id", projectId).single(),
    fetchAllRows<OverheadReceiptSource>((f, t) => supabase.from("payments_received")
      .select("id,project_id,received_date,amount").eq("project_id", projectId).order("id").range(f, t)),
    allocationOverheadProjects(service),
  ]);
  if (project.error || !project.data) throw new Error("Project not found or not accessible.");
  // Never restrict the first receipt read to the current year. A historical
  // receipt added later must expand coverage and invalidate the prior audit.
  const years = [...new Set(jobReceipts.map(r => overheadReceiptMonth(r.received_date)?.slice(0, 4)).filter((y): y is string => !!y))].sort();
  const overheadIdsKey = JSON.stringify(overheadProjects.map(p => p.id).sort());
  const sources = await Promise.all(years.map(year => allocationYearSources(year, overheadIdsKey, service)));
  const refreshedReceipts = await fetchAllRows<OverheadReceiptSource>((f, t) => supabase.from("payments_received")
    .select("id,project_id,received_date,amount").eq("project_id", projectId).order("id").range(f, t));
  if (JSON.stringify(jobReceipts) !== JSON.stringify(refreshedReceipts)) throw new Error("Job receipts changed while loading overhead; refresh the audit.");
  return calculateOverheadAllocation({ projectId, jobReceipts, overheadProjects, companyReceipts: sources.flatMap(s => s.companyReceipts), payroll: sources.flatMap(s => s.payroll), bills: sources.flatMap(s => s.bills), asOf: new Date().toISOString() });
}
