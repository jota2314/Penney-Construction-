import { scheduleProgress, isMasterPhase } from "@/lib/schedule/progress";
import { withEffectiveScheduleDates } from "@/lib/schedule/cascade";
import type { Metadata } from "next";
import { Suspense } from "react";
import { Header } from "@/components/layout/header";
import { requireAuth } from "@/lib/auth/require-auth";
import { getScopedProjectIds } from "@/lib/auth/scoped-projects";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { ProjectsView } from "@/components/projects/projects-view";
import { fetchTimeEntriesCompat } from "@/lib/crew/time-entries-compat";
import { getTeamMembers } from "@/lib/actions/projects";
import { pickCardEstimate, projectCardValue, type CardEstimate } from "@/lib/projects/card-value";

export const metadata: Metadata = { title: "Projects | Penney Construction" };

// Only proposals that are real numbers — accepted, sent, or Ryan-approved.
// Drafts and dead options must not price the card.
const CARD_ESTIMATE_STATUSES = ["accepted", "sent", "approved"];

async function ProjectsContent() {
  const user = await requireAuth();
  const supabase = await createClient();
  const scopedIds = await getScopedProjectIds(supabase, user.profile);

  const now = new Date();
  const weekAgo = new Date(now);
  weekAgo.setDate(weekAgo.getDate() - 7);

  const [teamMembers, { data: projects }, { data: cardStats }, { data: recentTime }, allPhases, allEstimates, approvedChangeOrders] = await Promise.all([
    getTeamMembers(),
    // Only the columns the cards/table actually render. `select("*")` was
    // shipping ~20 unused columns per project into the client payload —
    // including scope_of_work and notes, which are long text.
    supabase
      .from("projects")
      .select(
        "id, project_number, name, status, project_type, phase, address, city, state, description, estimated_value, contract_value, contract_estimate_id, contract_locked_at, contract_locked_amount, assigned_pm, progress, walkthrough_scheduled_at, updated_at, created_at, customer:customers(first_name, last_name, email, phone)"
      )
      // Internal cost centers stay available to crew clock-in and cost capture,
      // but must not appear in the customer project list or its value totals.
      .eq("is_overhead", false)
      .not("project_number", "in", "(PC-2026-171,PC-2026-162,PC-2026-179)")
      .order("updated_at", { ascending: false }),
    // Per-project counters (recent emails, recent quotes, open todos,
    // walkthroughs) aggregated in Postgres. These used to be four separate
    // queries pulling raw rows to count in JS — the emails one alone returned
    // ~1,100 rows and got silently clipped by PostgREST's 1000-row cap, which
    // undercounted heat on the busiest jobs.
    supabase.rpc("project_card_stats", { since: weekAgo.toISOString() }),
    // Count recent field shifts per project (last 7 days) — single clock
    // system = daily_logs. This only nudges the card "heat" score, so a labor
    // load failure must not take the whole project list down with it (10/3/26:
    // one sub-portal post with no author 500'd /projects for everyone).
    fetchTimeEntriesCompat(supabase, { since: weekAgo.toISOString() })
      .then((data) => ({ data }))
      .catch((err) => {
        console.error("[projects] recent field shifts unavailable:", err);
        return { data: [] as Awaited<ReturnType<typeof fetchTimeEntriesCompat>> };
      }),
    // Schedule phases for progress + live phase label. Paged: the table
    // grows ~13 rows per job and a plain select silently clips at 1000.
    fetchAllRows((from, to) =>
      supabase
        .from("schedule_phases")
      .select("id, project_id, name, status, start_date, end_date, planned_start_date, planned_end_date, is_confirmed, is_manually_scheduled, sort_order, phase_scope, event_type, actual_completed_at")
        .not("project_id", "is", null)
        .order("id")
        .range(from, to)
    ),
    // Latest estimate total per project — this is the real number we
    // want to show on the card, not the initial estimated_value guess.
    fetchAllRows((from, to) =>
      supabase
        .from("estimates")
        .select("id, project_id, total_price, created_at, status, version, is_option")
        .not("project_id", "is", null)
        .in("status", CARD_ESTIMATE_STATUSES)
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to)
    ),
    // Approved change orders move the price of the job, so they move the card.
    fetchAllRows((from, to) =>
      supabase
        .from("change_orders")
        .select("id, project_id, price_impact")
        .eq("status", "approved")
        .order("id")
        .range(from, to)
    ),
  ]);

  type CardStat = {
    project_id: string;
    email_count: number;
    quote_count: number;
    open_todo_count: number;
    walkthrough_count: number;
    walkthrough_latest: string | null;
  };
  const stats = (cardStats ?? []) as CardStat[];

  // Build heat scores per project
  const heatMap: Record<string, number> = {};
  for (const s of stats) {
    const score =
      Number(s.email_count) * 2 +
      Number(s.quote_count) * 3 +
      Number(s.open_todo_count) * 1;
    if (score > 0) heatMap[s.project_id] = score;
  }
  for (const te of recentTime ?? []) {
    if (te.project_id) heatMap[te.project_id] = (heatMap[te.project_id] || 0) + 2;
  }

  // Compute progress per project from schedule phases. Crew-dispatch rows
  // (event_type "crew") share the table but aren't construction phases —
  // counting them deflates progress every time someone gets scheduled.
  const progressMap: Record<string, number> = {};
  const phasesByProject = new Map<string, typeof allPhases>();
  for (const ph of allPhases) {
    if (!ph.project_id) continue;
    const rows = phasesByProject.get(ph.project_id) ?? [];
    rows.push(ph);
    phasesByProject.set(ph.project_id, rows);
  }
  for (const [pid, rows] of phasesByProject) {
    progressMap[pid] = scheduleProgress(rows).percent;
  }
  const effectivePhases = [...phasesByProject.values()].flatMap(rows => withEffectiveScheduleDates(rows.filter(isMasterPhase)));

  // Live phase label per project: what the schedule says is happening today
  // (or the next phase starting within two weeks). The hand-set
  // projects.phase goes stale — jobs read "Pre-Con" at 70% built.
  const todayStr = now.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const horizon = new Date(now);
  horizon.setDate(horizon.getDate() + 14);
  const horizonStr = horizon.toISOString().slice(0, 10);
  const activePhaseMap: Record<string, { name: string; inProgress: boolean }> = {};
  const upcomingPhaseMap: Record<string, { name: string; start: string }> = {};
  for (const ph of effectivePhases) {
    if (!ph.project_id || !isMasterPhase(ph) || !ph.name) continue;
    if (ph.status === "completed") continue;
    if (ph.start_date && ph.end_date && ph.start_date <= todayStr && ph.end_date >= todayStr) {
      const prev = activePhaseMap[ph.project_id];
      if (!prev || (ph.status === "in_progress" && !prev.inProgress)) {
        activePhaseMap[ph.project_id] = { name: ph.name, inProgress: ph.status === "in_progress" };
      }
    } else if (ph.start_date && ph.start_date > todayStr && ph.start_date <= horizonStr) {
      const prev = upcomingPhaseMap[ph.project_id];
      if (!prev || ph.start_date < prev.start) {
        upcomingPhaseMap[ph.project_id] = { name: ph.name, start: ph.start_date };
      }
    }
  }

  // The proposal that prices each project: the stamped contract estimate,
  // else the newest base estimate. Add-on options never price the card (see
  // pickCardEstimate). Keep the id so the table can deep-link to the proposal.
  const estimatesByProject = new Map<string, CardEstimate[]>();
  for (const e of allEstimates) {
    if (!e.project_id) continue;
    const rows = estimatesByProject.get(e.project_id) ?? [];
    rows.push(e);
    estimatesByProject.set(e.project_id, rows);
  }
  const latestEstimateMap: Record<string, { id: string; total: number }> = {};
  for (const p of projects ?? []) {
    const picked = pickCardEstimate(estimatesByProject.get(p.id) ?? [], p.contract_estimate_id);
    if (picked) latestEstimateMap[p.id] = { id: picked.id, total: Number(picked.total_price) || 0 };
  }

  const changeOrderMap: Record<string, number> = {};
  for (const co of approvedChangeOrders) {
    if (!co.project_id) continue;
    changeOrderMap[co.project_id] = (changeOrderMap[co.project_id] || 0) + (Number(co.price_impact) || 0);
  }

  // Preserve server-side visibility; My Projects is a separate default view.
  const visibleProjects =
    scopedIds === null
      ? projects ?? []
      : (projects ?? []).filter((p) => scopedIds.has(p.id));

  // Walkthrough count + latest visit per project (aggregated in Postgres).
  const walkthroughMap: Record<string, { count: number; latest: string | null }> = {};
  for (const s of stats) {
    const count = Number(s.walkthrough_count);
    if (count > 0) {
      walkthroughMap[s.project_id] = { count, latest: s.walkthrough_latest };
    }
  }

  const managerNames = new Map(teamMembers.map((member) => [member.id, member.full_name?.trim() || member.email]));

  // Add ownership, heat scores, progress, and latest estimate to projects.
  const projectsWithHeat = visibleProjects.map((p) => ({
    ...p,
    project_manager_name: p.assigned_pm ? managerNames.get(p.assigned_pm) ?? "Assigned manager unavailable" : null,
    // supabase-js types a to-one FK join as an array; at runtime it's an object.
    customer: p.customer as unknown as { first_name: string; last_name: string; email: string | null; phone: string | null } | null,
    heatScore: heatMap[p.id] || 0,
    progress: progressMap[p.id] ?? null,
    current_phase_name: activePhaseMap[p.id]?.name ?? upcomingPhaseMap[p.id]?.name ?? null,
    latest_estimate_total: latestEstimateMap[p.id]?.total ?? null,
    // Today's price of the job: contract (or current proposal) + approved change orders.
    card_value: projectCardValue({
      contractLockedAt: p.contract_locked_at,
      contractLockedAmount: p.contract_locked_amount,
      contractValue: p.contract_value,
      estimateTotal: latestEstimateMap[p.id]?.total,
      estimatedValue: p.estimated_value,
      approvedChangeOrders: changeOrderMap[p.id],
    }),
    latest_estimate_id: latestEstimateMap[p.id]?.id ?? null,
    walkthrough_count: walkthroughMap[p.id]?.count ?? 0,
    walkthrough_latest: walkthroughMap[p.id]?.latest ?? null,
  }));

  return <ProjectsView projects={projectsWithHeat} viewerId={user.profile?.id ?? user.id} />;
}

export default function ProjectsPage() {
  return (
    <>
      <Header title="Projects" backHref="/command-center" backLabel="Command Center" />
      <div className="flex flex-1 flex-col gap-4 overflow-auto p-4 sm:gap-6 sm:p-6">
        {/* Stream the data in behind the shell — the header and nav paint
            immediately instead of the whole route blocking on the queries.
            The boundary also keeps useSearchParams() in ProjectsView from
            deopting the route. */}
        <Suspense
          fallback={
            <div className="space-y-4">
              <div className="h-12 rounded-xl bg-muted animate-pulse" />
              <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="h-44 rounded-xl bg-muted animate-pulse" />
                ))}
              </div>
            </div>
          }
        >
          <ProjectsContent />
        </Suspense>
      </div>
    </>
  );
}
