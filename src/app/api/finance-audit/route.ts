import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/auth/get-user";
import { createAdminClient } from "@/lib/supabase/admin";
import { canCloseOwnJob, canRunJobAudit } from "@/lib/auth/role-access";
import { serviceCaller } from "@/lib/finance/audit-service-caller";
import { loadSnapshot, reviewJob } from "@/lib/job-review/service";
import { financialRows } from "@/lib/crew/load-labor-ledger";
import {
  fingerprint,
  sourceRegister,
  type Evidence,
} from "@/lib/job-review/engine";
import { finalAuditReadiness, finalAuditCoverageRequirements } from "@/lib/finance/final-audit";
import { getFinanceWorkspace } from "@/lib/finance/workspace-data";
import { getJobOverheadAllocation } from "@/lib/finance/overhead";
import { splitOverheadBlockers } from "@/lib/finance/overhead-allocation";

export const maxDuration = 60;
const uuid = z.string().uuid();
const note = z.string().trim().min(20).max(3000);
const money = z.number().int().min(0).max(100_000_000_000);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("status"), project_id: uuid }).strict(),
  z.object({ action: z.literal("prepare"), project_id: uuid }).strict(),
  z
    .object({
      action: z.literal("forecast"),
      project_id: uuid,
      run_id: uuid,
      remaining: money,
      note,
    })
    .strict(),
  z
    .object({
      action: z.literal("finalize"),
      project_id: uuid,
      run_id: uuid,
      closed_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      report_file_id: uuid,
      note,
      payroll_burden: money,
      overhead_fingerprint: z.string().min(1).max(256),
      overhead_accepted: z.literal(true),
      attested: z.literal(true),
    })
    .strict(),
  z
    .object({
      action: z.literal("add_overhead"),
      project_id: uuid,
      record_id: uuid,
      overhead_fingerprint: z.string().min(1).max(256),
      overhead_accepted: z.literal(true),
    })
    .strict(),
  z
    .object({
      action: z.literal("reopen"),
      project_id: uuid,
      record_id: uuid,
      note,
    })
    .strict(),
]);
export async function POST(request: NextRequest) {
  try {
    // The Penney MCP calls with the service key and the caller it verified.
    const viaService = request.headers.get("x-service-key") !== null;
    if (!viaService && request.headers.get("origin") !== request.nextUrl.origin)
      return NextResponse.json(
        { error: "Same-origin request required." },
        { status: 403 },
      );
    const user = viaService ? await serviceCaller(request) : await getUser();
    if (!user || user.isImpersonating || !canRunJobAudit(user.profile?.role))
      return NextResponse.json(
        { error: "Sign in with your own office account." },
        { status: 403 },
      );
    const input = schema.parse(await request.json());
    const serviceDb = viaService ? createAdminClient() : undefined;
    const serviceActor = viaService ? user : undefined;
    let closesOwnJob = false;
    if (serviceDb && user.profile?.role === "project_manager") {
      const { data: own, error } = await serviceDb.from("projects").select("assigned_pm").eq("id", input.project_id).maybeSingle();
      if (error || !own || own.assigned_pm !== user.id)
        return NextResponse.json({ error: "That job is not assigned to you." }, { status: 403 });
      closesOwnJob = canCloseOwnJob({ id: user.id, role: user.profile.role, email: user.email }, own.assigned_pm);
    }
    if (
      !(["finalize", "add_overhead"].includes(input.action) && closesOwnJob) &&
      !["prepare", "status"].includes(input.action) &&
      !["owner", "precon_manager"].includes(user.profile?.role ?? "")
    )
      return NextResponse.json(
        {
          error:
            "An owner or preconstruction manager must approve forecasts and final audits.",
        },
        { status: 403 },
      );
    if (input.action === "status") {
      const workspace = await getFinanceWorkspace(input.project_id, serviceActor);
      const job = workspace.jobs.find((j) => j.id === input.project_id);
      if (!job) return NextResponse.json({ error: "Project not found." }, { status: 404 });
      return NextResponse.json({ job, canFinalize: workspace.canFinalize, today: workspace.today, auditError: workspace.auditError }, { headers: { "Cache-Control": "no-store" } });
    }
    const db = createAdminClient();
    const actor = user.profile?.full_name || user.email;
    const loadEvidence = async () =>
      (await financialRows((f, t) =>
        db
          .from("job_review_evidence")
          .select("*")
          .eq("project_id", input.project_id)
          .order("id")
          .range(f, t),
      )) as Evidence[];
    if (input.action === "prepare") {
      const review = await reviewJob(user.id, input.project_id);
      const [snapshot, evidence, files, head, overhead] = await Promise.all([
        loadSnapshot(user.id, input.project_id),
        loadEvidence(),
        financialRows((f, t) =>
          db
            .from("project_files")
            .select("id,filename,storage_path")
            .eq("project_id", input.project_id)
            .order("id")
            .range(f, t),
        ),
        db
          .from("project_finance_records")
          .select("id,kind,created_at,overhead_pending:payload->overhead_pending")
          .eq("project_id", input.project_id)
          .neq("kind", "forecast")
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(1)
          .maybeSingle(),
        getJobOverheadAllocation(input.project_id, serviceDb),
      ]);
      if (head.error)
        throw new Error(
          "Audit history unavailable. Apply the finance migration before finalizing.",
        );
      const readiness = finalAuditReadiness(snapshot, evidence);
      const waiting = splitOverheadBlockers(overhead.blockers);
      return NextResponse.json(
        {
          review,
          blockers: [...readiness.blockers, ...waiting.blocking],
          // Months whose overhead is not in yet. The job can close without them.
          overhead_pending: waiting.pending,
          coverageRequirements: finalAuditCoverageRequirements(snapshot),
          // A PM sees this job's share, never the company's monthly books.
          overhead: viaService && user.profile?.role === "project_manager"
            ? { allocated: overhead.allocated, fingerprint: overhead.fingerprint, blockers: overhead.blockers }
            : overhead,
          files: files.filter((f) => f.storage_path),
          head: head.data,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (input.action === "reopen") {
      const result = await db.rpc("append_project_finance_record", {
        p_actor: user.id,
        p_project: input.project_id,
        p_kind: "reopen",
        p_run: null,
        p_expected_head: input.record_id,
        p_closed_on: null,
        p_payload: { note: input.note },
        p_evidence: null,
      });
      if (result.error) throw new Error(result.error.message);
      return NextResponse.json({ id: result.data });
    }
    if (input.action === "add_overhead") {
      const head = await db
        .from("project_finance_records")
        .select("id,kind,payload")
        .eq("project_id", input.project_id)
        .neq("kind", "forecast")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      const closed = head.data?.payload as Record<string, unknown> | undefined;
      if (head.error || !head.data || !closed || head.data.kind !== "final" || !closed.overhead_pending || head.data.id !== input.record_id)
        throw new Error("This job is not waiting on overhead. Refresh and check.");
      const [workspace, overhead] = await Promise.all([
        getFinanceWorkspace(input.project_id, serviceActor),
        getJobOverheadAllocation(input.project_id, serviceDb),
      ]);
      const job = workspace.jobs.find((j) => j.id === input.project_id);
      if (!job || workspace.auditError) throw new Error("Project financial history unavailable.");
      if (job.cost !== closed.cost || job.contract !== closed.contract || job.financialBasis !== closed.financial_basis)
        throw new Error("This job's costs or contract changed after it closed. An owner or Jorge needs to reopen it first.");
      if (overhead.blockers.length || overhead.allocated === null)
        throw new Error(`The overhead is not ready yet: ${overhead.blockers.join(" ")}`);
      if (overhead.fingerprint !== input.overhead_fingerprint)
        throw new Error("Company overhead or receipts changed. Refresh and review the new number.");
      const { overhead_pending: _pending, ...kept } = closed;
      void _pending;
      const contract = Number(closed.contract);
      const finalCost = Number(closed.cost) + Number(closed.payroll_burden) + Number(closed.bills_to_come ?? 0) + overhead.allocated;
      const result = await db.rpc("complete_project_finance_overhead", {
        p_actor: user.id,
        p_project: input.project_id,
        p_expected_head: input.record_id,
        p_payload: {
          ...kept,
          allocated_overhead: overhead.allocated,
          overhead_allocation: overhead,
          final_cost: finalCost,
          profit: contract - finalCost,
          margin: contract ? (contract - finalCost) / contract : null,
          overhead_added_at: new Date().toISOString(),
        },
      });
      if (result.error) throw new Error(result.error.message);
      return NextResponse.json({ id: result.data, actor, profit: contract - finalCost, overhead: overhead.allocated });
    }
    const [snapshot, evidence, run, head] = await Promise.all([
      loadSnapshot(user.id, input.project_id),
      loadEvidence(),
      db
        .from("job_review_runs")
        .select("id,fingerprint,checked_at")
        .eq("id", input.run_id)
        .eq("project_id", input.project_id)
        .eq("actor_id", user.id)
        .single(),
      db
        .from("project_finance_records")
        .select("id,kind")
        .eq("project_id", input.project_id)
        .neq("kind", "forecast")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (run.error || !run.data || head.error)
      throw new Error("Reload the audit preview before saving.");
    if (head.data?.kind === "final")
      throw new Error(
        "Reopen the final audit before changing the forecast or final P&L.",
      );
    if (
      Date.now() - Date.parse(run.data.checked_at) > 30 * 60_000 ||
      fingerprint(sourceRegister(snapshot)) !== run.data.fingerprint
    )
      throw new Error(
        "Project records changed or the preview expired. Refresh and check the new numbers.",
      );
    const { review, blockers } = finalAuditReadiness(snapshot, evidence);
    const workspace = await getFinanceWorkspace(input.project_id, serviceActor);
    const job = workspace.jobs.find((j) => j.id === input.project_id);
    if (!job || workspace.auditError)
      throw new Error("Project financial history unavailable.");
    if (
      job.cost !== review.money.recorded_cost ||
      job.contract !== review.money.contract
    )
      throw new Error(
        "Project totals changed during review. Refresh the preview.",
      );
    const common = {
      contract: review.money.contract,
      cost: review.money.recorded_cost,
      budget: review.money.cost_budget,
      hours: review.money.net_minutes / 60,
      note: input.note,
      review_id: input.run_id,
      financial_basis: job.financialBasis,
    };
    let payload: Record<string, unknown> = { ...common };
    let closedOn: string | null = null;
    if (input.action === "forecast") {
      if (input.remaining < review.money.known_unbilled_commitments)
        throw new Error(
          "Remaining cost must include the known unbilled commitments.",
        );
      payload = { ...payload, remaining: input.remaining };
    } else {
      // The client accepts a displayed basis; it cannot submit its own overhead amount.
      const overhead = await getJobOverheadAllocation(input.project_id, serviceDb);
      if (overhead.fingerprint !== input.overhead_fingerprint)
        throw new Error("Company overhead or receipts changed. Refresh the audit and review the new allocation.");
      const waiting = splitOverheadBlockers(overhead.blockers);
      if (waiting.blocking.length || (overhead.allocated === null && !waiting.pending.length))
        throw new Error(`Overhead allocation is not ready: ${overhead.blockers.join(" ")}`);
      if (blockers.length)
        throw new Error(
          `Final audit is blocked: ${blockers.slice(0, 3).join(" ")}`,
        );
      const today = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/New_York",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      if (
        input.closed_on > today ||
        new Date(`${input.closed_on}T12:00:00Z`).toISOString().slice(0, 10) !==
          input.closed_on
      )
        throw new Error("Choose a valid closing date on or before today.");
      const file = snapshot.records.project_files.find(
        (f) => f.id === input.report_file_id,
      );
      const version = snapshot.records.storage_objects.find(
        (o) =>
          o.path === file?.storage_path &&
          o.bucket === (file?.storage_bucket || "project-files") &&
          o.available &&
          (o.version || o.etag),
      );
      if (!file || !version)
        throw new Error(
          "Choose an accessible, versioned final audit report from this project's Files.",
        );
      // Accepted quotes not billed yet, carried at the quoted price.
      const billsToCome = review.money.known_unbilled_commitments;
      // Closed before the month's overhead is in: no final cost or profit yet.
      const finalCost = overhead.allocated === null
        ? null
        : review.money.recorded_cost + input.payroll_burden + billsToCome + overhead.allocated;
      const profit = finalCost === null ? null : review.money.contract! - finalCost;
      payload = {
        ...payload,
        final_cost: finalCost,
        payroll_burden: input.payroll_burden,
        ...(billsToCome > 0 ? { bills_to_come: billsToCome, commitments: review.commitments } : {}),
        allocated_overhead: overhead.allocated,
        ...(overhead.allocated === null ? { overhead_pending: waiting.pending } : {}),
        overhead_allocation: overhead,
        gross_profit: review.money.contract! - review.money.recorded_cost - input.payroll_burden - billsToCome,
        profit,
        margin: review.money.contract && profit !== null ? profit / review.money.contract : null,
        report_file_id: file.id,
        report_name: file.filename,
        report_version: version,
        scopes: review.scopes,
        received: review.money.received,
        collections: review.collections,
        source_register: sourceRegister(snapshot),
        evidence,
        attestation:
          "Reviewer confirmed completion, final costs, payroll burden, permits/inspections, allowance reconciliation, client acceptance and the disposition of remaining receivables/payables against the saved report; accepted allocating recorded monthly company overhead by this job's share of net recorded receipts.",
      };
      closedOn = input.closed_on;
    }
    const result = await db.rpc("append_project_finance_record", {
      p_actor: user.id,
      p_project: input.project_id,
      p_kind: input.action === "forecast" ? "forecast" : "final",
      p_run: input.run_id,
      p_expected_head: head.data?.id ?? null,
      p_closed_on: closedOn,
      p_payload: payload,
      p_evidence: evidence,
    });
    if (result.error) throw new Error(result.error.message);
    return NextResponse.json({ id: result.data, actor });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof z.ZodError
            ? "Check the required audit fields."
            : error instanceof Error
              ? error.message
              : "Audit could not be saved.",
      },
      { status: 409 },
    );
  }
}
