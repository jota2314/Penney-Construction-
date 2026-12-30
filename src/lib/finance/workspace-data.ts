import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAuth } from "@/lib/auth/require-auth";
import type { AuthUser } from "@/types/auth";
import { canRunJobAudit, canSeeBoardMoney } from "@/lib/auth/role-access";
import { financialRows, loadLaborLedger } from "@/lib/crew/load-labor-ledger";
import { pickCurrentEstimate } from "@/lib/estimates/current";
import { lineCost } from "@/lib/estimates/line-item-financials";
import { fingerprint, sourceRegister } from "@/lib/job-review/engine";
import { loadSnapshot } from "@/lib/job-review/service";
import { buildOpenBills, type BillRecord } from "./open-bills";
import { getJobOverheadAllocation } from "./overhead";
import { splitOverheadBlockers } from "./overhead-allocation";
import { findAttention } from "./attention";
import {
  notFinalLabel,
  cents,
  total,
  latestRecords,
  collectionBalance,
  isActionableCollection,
  type ProjectHealth,
  type FinanceRecord,
  type CollectionRow,
} from "./workspace-model";

/** `serviceActor`: a caller a service route already verified for this one job. */
export const getFinanceWorkspace = cache(async (finalProjectId?: string, serviceActor?: AuthUser) => {
  if (serviceActor && !finalProjectId) throw new Error("Choose one job.");
  const user = serviceActor ?? await requireAuth();
  // PMs only through a single-job audit call (the audit route returns that
  // job alone); the company-wide workspace stays with the money viewers.
  const role = user.profile?.role;
  if (!canSeeBoardMoney(role) && !(finalProjectId && canRunJobAudit(role)))
    throw new Error("Office financial access required.");
  const service = serviceActor ? createAdminClient() : undefined;
  const db = service ?? await createClient();
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [
    projects,
    bills,
    receipts,
    invoices,
    estimates,
    lines,
    changes,
    labor,
    reviews,
    recordResult,
  ] = await Promise.all([
    financialRows((f, t) =>
      db
        .from("projects")
        .select(
          "id,name,project_number,status,is_overhead,actual_end_date,contract_locked_amount,contract_value,contract_estimate_id",
        )
        .order("id")
        .range(f, t),
    ),
    financialRows((f, t) =>
      db
        .from("invoices")
        .select(
          "id,project_id,amount,paid_amount,payment_status,payment_method,source,review_status,review_reason,duplicate_of_id,estimate_line_item_id,vendor_name,invoice_number,invoice_date,due_date,split_group_id,pay_approval_status,approved_for_pay_at,description,projects(name,project_number)",
        )
        .is("duplicate_of_id", null)
        .order("id")
        .range(f, t),
    ),
    financialRows((f, t) =>
      db
        .from("payments_received")
        .select("id,project_id,client_invoice_id,amount,received_date,reference_number")
        .order("id")
        .range(f, t),
    ),
    financialRows((f, t) =>
      db
        .from("client_invoices")
        .select(
          "id,project_id,invoice_number,title,amount,paid_amount,status,sent_to_client_at,due_date,invoice_date",
        )
        .order("id")
        .range(f, t),
    ),
    financialRows((f, t) =>
      db
        .from("estimates")
        .select("id,project_id,version,status")
        .order("version", { ascending: false })
        .order("id")
        .range(f, t),
    ),
    financialRows((f, t) =>
      db
        .from("estimate_line_items")
        .select("id,estimate_id,cost,total_cost,is_section_header,change_order_id")
        .order("id")
        .range(f, t),
    ),
    financialRows((f, t) =>
      db
        .from("change_orders")
        .select("id,project_id,status,price_impact,cost_impact")
        .eq("status", "approved")
        .order("id")
        .range(f, t),
    ),
    loadLaborLedger(db, !!service),
    // Saved review snapshots are service-only. After the office gate above,
    // expose only their project/date index, never raw source registers.
    financialRows((f, t) =>
      createAdminClient()
        .from("job_review_runs")
        .select("id,project_id,checked_at")
        .order("checked_at", { ascending: false })
        .order("id")
        .range(f, t),
    ),
    financialRows((f, t) =>
      db
        .from("project_finance_records")
        .select("id,project_id,kind,created_at,actor_name,closed_on,payload")
        .order("created_at", { ascending: false })
        .order("id")
        .range(f, t),
    )
      .then((data) => ({ data, error: null as string | null }))
      .catch(() => ({
        data: [],
        error:
          "Saved audit history could not load. Finalization is unavailable until it loads.",
      })),
  ]);
  const records = recordResult.data as FinanceRecord[];
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const nyDay = (iso: string) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(iso));
  const daysBetween = (from: string, to: string) =>
    Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / 86400000));
  const collections: CollectionRow[] = invoices.flatMap((i) => {
    const result = collectionBalance(
      i,
      receipts.filter((r) => r.client_invoice_id === i.id),
    );
    if (!result || (!result.balance && !result.issue)) return [];
    const sent = i.sent_to_client_at ? nyDay(i.sent_to_client_at) : null;
    return [
      {
        id: i.id,
        projectId: i.project_id,
        projectName: names.get(i.project_id) ?? "Unknown project",
        number: i.invoice_number,
        title: i.title,
        amount: cents(i.amount) ?? 0,
        balance: result.balance,
        due: i.due_date,
        daysLate: i.due_date
          ? Math.max(
              0,
              Math.floor(
                (Date.parse(today) - Date.parse(i.due_date)) / 86400000,
              ),
            )
          : 0,
        sent,
        daysWaiting: sent ? daysBetween(sent, today) : 0,
        loggedPayment: null,
        issue: result.issue,
      },
    ];
  });
  // Checks are often logged from the deposit side without being linked to the
  // invoice. An unlinked receipt on the job for exactly the open balance,
  // received after the invoice was issued, pays that invoice: it is neither
  // owed nor flagged (Jorge 11/10/26, "that shit is already good"). Each
  // receipt pays one invoice, oldest invoice first. No record is changed.
  const issuedOn = new Map(
    invoices.map((i) => {
      const sentDay = i.sent_to_client_at ? nyDay(i.sent_to_client_at) : null;
      const day = [sentDay, i.invoice_date].filter(Boolean).sort()[0] ?? null;
      return [i.id, day];
    }),
  );
  const claimed = new Set<string>();
  for (const row of [...collections].sort((a, b) => (a.sent ?? "").localeCompare(b.sent ?? ""))) {
    const from = issuedOn.get(row.id);
    if (row.issue || !row.balance || !from) continue;
    const earliest = new Date(Date.parse(from) - 3 * 86400000).toISOString().slice(0, 10);
    const match = receipts.find(
      (r) =>
        !r.client_invoice_id &&
        !claimed.has(r.id) &&
        r.project_id === row.projectId &&
        cents(r.amount) === row.balance &&
        !!r.received_date &&
        r.received_date >= earliest,
    );
    if (!match) continue;
    claimed.add(match.id);
    row.loggedPayment = {
      amount: row.balance,
      date: match.received_date,
      reference: match.reference_number ?? null,
    };
  }
  const jobs: ProjectHealth[] = projects
    .filter((p) => !p.is_overhead)
    .map((p) => {
      const jobBills = bills.filter((b) => b.project_id === p.id),
        shifts = labor.rows.filter(
          (l) => l.project_id === p.id && l.rawMinutes > 0,
        );
      const estimate = pickCurrentEstimate(
        estimates.filter((e) => e.project_id === p.id),
        p.contract_estimate_id,
      );
      const budgetLines = lines.filter(
        (l) => l.estimate_id === estimate?.id && !l.is_section_header,
      );
      const base = cents(p.contract_locked_amount ?? p.contract_value),
        co = changes.filter((c) => c.project_id === p.id);
      // Every change order — draft and void included — writes a cost line
      // into the estimate. Budget = the base estimate lines plus the cost of
      // APPROVED change orders, the same rule the contract follows
      // (locked price + approved change-order price).
      const baseLines = budgetLines.filter((l) => !l.change_order_id);
      const rawBudget =
        estimate &&
        baseLines.length &&
        baseLines.every((l) => l.cost != null || l.total_cost != null)
          ? total(baseLines, (l) => Math.round(lineCost(l) * 100)) +
            total(co, (c) => cents(c.cost_impact) ?? 0)
          : null;
      const budget = rawBudget !== null && rawBudget > 0 ? rawBudget : null;
      const contract =
        base === null || co.some((c) => cents(c.price_impact) === null)
          ? null
          : base + total(co, (c) => cents(c.price_impact) ?? 0);
      const vendorCost = total(jobBills, (b) => cents(b.amount) ?? 0),
        laborCost = total(shifts, (l) => l.projectCostCents),
        cost = vendorCost + laborCost;
      const received = total(
        receipts.filter((r) => r.project_id === p.id),
        (r) => cents(r.amount) ?? 0,
      );
      const invoiced = total(
        invoices.filter(
          (i) =>
            i.project_id === p.id &&
            !!i.sent_to_client_at &&
            !["draft", "void", "voided", "cancelled"].includes(i.status),
        ),
        (i) => cents(i.amount) ?? 0,
      );
      const { audit, forecast } = latestRecords(
        records.filter((r) => r.project_id === p.id),
      );
      const financialBasis = fingerprint({
        project: p,
        bills: jobBills,
        shifts,
        budgetLines,
        changes: co,
        receipts: receipts.filter((r) => r.project_id === p.id),
        invoices: invoices.filter((r) => r.project_id === p.id),
      });
      const warnings: string[] = [];
      if (contract === null)
        warnings.push("Contract amount needs verification");
      if (budget === null) warnings.push("Cost budget missing or incomplete");
      if (co.some((c) => cents(c.cost_impact) === null))
        warnings.push("Approved change order has no cost — budget may be low");
      if (jobBills.some((b) => cents(b.amount) === null))
        warnings.push("Bill amount missing");
      if (
        jobBills.some(
          (b) =>
            b.review_status !== "ok" ||
            !budgetLines.some((l) => l.id === b.estimate_line_item_id),
        )
      )
        warnings.push("Bills need source or budget-line review");
      if (jobBills.some((b) => /^(qb(?:_|$)|quickbooks)/i.test(b.source ?? "")))
        warnings.push("Imported costs need Penney source verification");
      if (shifts.some((l) => l.rate === null))
        warnings.push("Missing crew pay rate");
      if (shifts.some((l) => l.open))
        warnings.push("Live crew hours are provisional");
      if (collections.some((i) => i.projectId === p.id && i.issue))
        warnings.push("Client receipts need reconciliation");
      const ownCollections = collections.filter(
        (i) => i.projectId === p.id && isActionableCollection(i),
      );
      return {
        id: p.id,
        name: p.name,
        number: p.project_number ?? "",
        status: p.status,
        closedOn: audit?.kind === "final" ? audit.closed_on : p.actual_end_date,
        contract,
        baseContract: base,
        changeOrderPrice: total(co, (c) => cents(c.price_impact) ?? 0),
        changeOrderCount: co.length,
        budget,
        vendorCost,
        laborCost,
        cost,
        hours: total(shifts, (l) => l.paidMinutes) / 60,
        received,
        invoiced,
        outstanding: total(ownCollections, (i) => i.balance),
        overdue: total(
          ownCollections.filter((i) => i.daysLate > 0),
          (i) => i.balance,
        ),
        warnings,
        reviewDate:
          reviews.find((r) => r.project_id === p.id)?.checked_at ?? null,
        audit,
        forecast,
        financialBasis,
        finalNeedsReview:
          audit?.kind === "final" &&
          (audit.payload.cost !== cost ||
            audit.payload.contract !== contract ||
            audit.payload.financial_basis !== financialBasis),
      };
    });
  // A saved allocation remains frozen. Changed or unavailable company sources
  // return the job to the review queue rather than silently revising its profit.
  const finalJobs = jobs.filter((j) => j.audit?.kind === "final" && (!finalProjectId || j.id === finalProjectId));
  for (let offset = 0; offset < finalJobs.length; offset += 4) {
  await Promise.all(finalJobs.slice(offset, offset + 4).map(async (job) => {
    const saved = job.audit!.payload.overhead_allocation;
    if (!saved) {
      job.finalNeedsReview = true;
      job.warnings.push("Final overhead basis needs verification");
      return;
    }
    try {
      const [current, snapshot, evidence] = await Promise.all([
        getJobOverheadAllocation(job.id, service),
        loadSnapshot(user.id, job.id),
        financialRows((f, t) => createAdminClient().from("job_review_evidence").select("*").eq("project_id", job.id).order("id").range(f, t)),
      ]);
      if (fingerprint(sourceRegister(snapshot)) !== fingerprint(job.audit!.payload.source_register) ||
          fingerprint(evidence) !== fingerprint(job.audit!.payload.evidence)) {
        job.finalNeedsReview = true;
        job.warnings.push("Audit source documents or verification evidence changed since closeout");
      }
      const pending = job.audit!.payload.overhead_pending;
      const waiting = splitOverheadBlockers(current.blockers);
      if (pending && !waiting.blocking.length) {
        // Closed on purpose before the month's overhead was in.
        job.warnings.push(waiting.pending.length ? notFinalLabel({ overhead_pending: pending })! : "Overhead is in. Add it to finish this job's profit");
      } else if (current.fingerprint !== saved.fingerprint || current.blockers.length) {
        job.finalNeedsReview = true;
        job.warnings.push("Company overhead or receipts changed since closeout");
      }
    } catch {
      job.finalNeedsReview = true;
      job.warnings.push("Final audit sources could not be rechecked");
    }
  }));
  }
  const estimateJob = new Map(estimates.map((e) => [e.id, e.project_id]));
  const attention = findAttention({
    bills,
    receipts,
    invoices,
    lineJob: new Map(
      lines.flatMap((l) => {
        const job = estimateJob.get(l.estimate_id);
        return job ? [[l.id, job] as [string, string]] : [];
      }),
    ),
    names,
  });
  return {
    today,
    jobs,
    collections,
    attention,
    records,
    auditError: recordResult.error,
    bills: buildOpenBills(bills as BillRecord[], today),
    canFinalize:
      !user.isImpersonating &&
      ["owner", "precon_manager"].includes(user.profile?.role ?? ""),
  };
});
