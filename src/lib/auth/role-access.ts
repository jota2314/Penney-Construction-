import { canUseTalkToOrder, isTalkToOrderPath } from "@/lib/materials/access";
import { canManageMarketing } from "@/lib/marketing/access";
import { canManageWebsiteInquiries } from "@/lib/inquiries/model";
import type { UserRole } from "@/types/auth";

/**
 * Route prefixes hidden from and blocked for project managers. PMs run their
 * assigned jobs — they don't get company financials, estimating/pricing,
 * owner dashboards, or app settings. Enforced in middleware (redirect) and
 * used to filter the sidebar/mobile nav.
 */
export const PM_BLOCKED_PREFIXES: readonly string[] = [
  "/ceo",
  "/estimates",
  "/cost-book",
  "/spent",
  "/payments",
  "/overhead",
  "/week",
  "/bids",
  "/bid-requests",
  "/proposals",
  "/vendors",
  "/invoices",
  "/employees",
  "/crm",
  "/settings",
  "/command-center/agents",
  "/hiring",
];

/**
 * Project sub-pages with company pricing/markup. PMs who run jobs
 * (CLIENT_BILLING_PM_EMAILS) open them on jobs assigned to them; the layouts
 * under those pages check the assignment (requireOwnProject). Other PMs don't.
 */
export const PM_BLOCKED_PROJECT_SUBPAGES = /^\/projects\/[^/]+\/(estimates|pricing|bids)(\/|$)/;

/**
 * Roles allowed to see and edit payroll (pay rates + editable hours):
 * owner, office admin, and precon manager (Jorge). Enforced in the payroll
 * server actions, the Crew Management tab, and the payroll_adjustments RLS.
 */
export const PAYROLL_ROLES: readonly string[] = [
  "owner",
  "office_admin",
  "precon_manager",
];

export function canViewPayroll(role: UserRole | string | null | undefined): boolean {
  return !!role && PAYROLL_ROLES.includes(role);
}

/** Jorge's two sign-ins — the allowlist for his Jorge-only sections. */
export const JORGE_EMAILS: readonly string[] = [
  "jbetancur@penneyconstructioninc.com",
  "jorgebetancurfx@gmail.com",
];

export function isJorge(email: string | null | undefined): boolean {
  if (!email) return false;
  return JORGE_EMAILS.includes(email.trim().toLowerCase());
}

/**
 * The CEO dashboard is Jorge + Ryan — an explicit email allowlist, not a
 * role check, because `owner` also covers Nicole and Shannon and they are
 * deliberately excluded. Ryan added 10/22, Jorge's call. This list gates
 * /ceo only; the Jorge-only sections below use JORGE_EMAILS, so adding
 * someone here does not open Agent Crew or estimating to them.
 */
export const CEO_DASHBOARD_EMAILS: readonly string[] = [
  ...JORGE_EMAILS,
  "rpenney@penneyconstructioninc.com",
];

export function canViewCeoDashboard(email: string | null | undefined): boolean {
  if (!email) return false;
  return CEO_DASHBOARD_EMAILS.includes(email.trim().toLowerCase());
}

/**
 * Sections that are Jorge's alone — his 8/24 spec: "agent crew just me,
 * estimating just me, meetings and walkthroughs just me, team hiring just
 * me, design just me." An email allowlist (JORGE_EMAILS) because `owner`
 * covers Ryan/Nicole/Shannon and they are deliberately excluded, exactly
 * like /design.
 *
 * /design keeps its own gate above (it also carries the RLS story);
 * estimate REVIEWS (/command-center/reviews) stay owner+precon — that's
 * where Ryan approves, and it is not part of this list on purpose.
 * /site-visits rides with walkthroughs (same legacy family).
 */
export const JORGE_ONLY_PREFIXES: readonly string[] = [
  "/command-center/agents", // Agent Crew
  "/estimates",
  "/cost-book",
  "/meetings",
  "/walkthroughs",
  "/site-visits",
  "/hiring",
];

export function isJorgeOnlyPath(pathname: string): boolean {
  return JORGE_ONLY_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
}

/**
 * Who can approve a vendor bill for payment: Jorge, Ryan, Howie, Bill, Milton and
 * Nicole. Howie and Bill came on 9/24 (the PMs who run the jobs can clear
 * their bills); Nicole on 10/16, Jorge's call, so she can approve as well as
 * pay. Milton (PM) on 11/19, Jorge's call. That means one person can now both approve and pay a bill. Every
 * approval still records who approved it, and Jorge + Ryan are CC'd on the
 * approval email. An email allowlist because `owner` also covers Shannon,
 * who stays out. Luis (office_admin) is deliberately NOT here: he can see
 * the books but can't clear a bill.
 *
 * This gates EVERY approve path: approveBillForPay (Invoices list, /spent,
 * Weekly Close), approveInvoiceForPay (project Invoices tab), the
 * approve-on-file checkbox in bills/commit, and /api/bills/pay-approval
 * (the Penney MCP, used from Claude and ChatGPT/Codex).
 */
export const BILL_PAY_APPROVER_EMAILS: readonly string[] = [
  "jbetancur@penneyconstructioninc.com",
  "jorgebetancurfx@gmail.com",
  "rpenney@penneyconstructioninc.com",
  "hclick@penneyconstructioninc.com",
  "bcrowley@penneyconstructioninc.com",
  "nsmith@penneyconstructioninc.com",
  "manderson@penneyconstructioninc.com",
];

/** Who the "only X can approve" refusals name. */
export const BILL_PAY_APPROVER_NAMES = "Jorge, Ryan, Howie, Bill, Milton or Nicole";

export function canApproveBillPay(email: string | null | undefined): boolean {
  if (!email) return false;
  return BILL_PAY_APPROVER_EMAILS.includes(email.trim().toLowerCase());
}

/**
 * Who can bind Penney to a subcontract: sign a work order, master agreement
 * or sub change order for Penney, send one, file a paper-signed copy, void a
 * signed one, and approve the agreement templates (the legal text). Ryan
 * only (ADDENDUM 2 of the sub portal v3 plan: there is no lawyer, so the
 * owner who answers for the contract is the one who approves it).
 *
 * Deliberately NOT `requireCountersigner` / ESTIMATE_REVIEW_ROLES: those
 * admit every `owner`, which today includes Bill Crowley, Aqil Khan, Nicole
 * and Shannon. An email allowlist, checked on the REAL signed-in profile, and
 * refused outright while impersonating: "view as" must never sign as Ryan,
 * and Jorge viewing as Ryan must not either.
 */
export const SUB_AGREEMENT_SIGNER_EMAILS: readonly string[] = [
  "rpenney@penneyconstructioninc.com",
];

/** Who the "only X can sign" refusals name. */
export const SUB_AGREEMENT_SIGNER_NAMES = "Ryan";

export function canSignSubAgreements(
  user:
    | {
        isImpersonating?: boolean;
        realProfile?: { email?: string | null } | null;
      }
    | null
    | undefined,
): boolean {
  if (!user || user.isImpersonating) return false;
  const email = user.realProfile?.email?.trim().toLowerCase();
  return !!email && SUB_AGREEMENT_SIGNER_EMAILS.includes(email);
}

/**
 * Who answers "which job and budget line is this?" when Nicole taps Ask for
 * help on a cost she cannot place. Budget lines come off the estimates, so
 * the people who wrote them are the ones who can answer: Jorge and Ryan.
 *
 * Deliberately its OWN list even though it currently matches the bill-pay
 * approvers — the two answer different questions ("what is this cost?" vs
 * "may we pay it?") and Jorge may want Howie on one and not the other.
 */
export const SPEND_HELP_RESPONDER_EMAILS: readonly string[] = [
  "jbetancur@penneyconstructioninc.com",
  "jorgebetancurfx@gmail.com",
  "rpenney@penneyconstructioninc.com",
];

export function canAnswerSpendHelp(email: string | null | undefined): boolean {
  if (!email) return false;
  return SPEND_HELP_RESPONDER_EMAILS.includes(email.trim().toLowerCase());
}

/**
 * Who can add, replace or remove a How-To Guide (/guides). Everyone in the
 * office and every PM can open the guides; Jorge and Ryan write them (Ryan's
 * 9/27 ask — he keeps the PM training guides, Jorge the Claude how-tos).
 *
 * Keep in step with the SQL `can_edit_how_to_guides()` function: that is the
 * real gate (how_to_guides RLS + the how-to-guides storage policies). This
 * check only decides whether the buttons show and lets the server actions
 * refuse early with a clear message.
 */
export const GUIDE_EDITOR_EMAILS: readonly string[] = [
  "jbetancur@penneyconstructioninc.com",
  "jorgebetancurfx@gmail.com",
  "rpenney@penneyconstructioninc.com",
];

export function canEditGuides(email: string | null | undefined): boolean {
  if (!email) return false;
  return GUIDE_EDITOR_EMAILS.includes(email.trim().toLowerCase());
}

/**
 * EOS (/eos) is the leadership team only — Rocks and the Scorecard carry
 * revenue, margin and cash numbers. An email allowlist, not a role check,
 * for the same reason the CEO dashboard uses one: roles don't line up with
 * the leadership team. Howie runs Operations but carries `field`, the same
 * role as every carpenter, and `owner` covers people either way.
 *
 * Keep this list in step with the `eos_team_members` rows — that table is the
 * real gate (all 13 `eos_*` tables have RLS policies keyed to it). This
 * allowlist only decides whether the nav item shows and middleware lets the
 * route through. Jorge is here twice on purpose: he signs in with the gmail
 * account, and both of his profiles are seated.
 */
export const EOS_TEAM_EMAILS: readonly string[] = [
  "rpenney@penneyconstructioninc.com",
  "jbetancur@penneyconstructioninc.com",
  "jorgebetancurfx@gmail.com",
  "nsmith@penneyconstructioninc.com",
  "hclick@penneyconstructioninc.com",
  "bcrowley@penneyconstructioninc.com",
  "spenney@penneyconstructioninc.com",
];

export function canViewEos(email: string | null | undefined): boolean {
  if (!email) return false;
  return EOS_TEAM_EMAILS.includes(email.trim().toLowerCase());
}

/**
 * The design studio (/design) is Jorge's personal sandbox — not a company
 * feature. A design in there is an unfinished idea: wrong tile, a layout that
 * was tried and abandoned, a room priced before anyone measured it. None of
 * that should reach the team, let alone a client.
 *
 * An email allowlist rather than a role check, for the same reason the CEO
 * dashboard uses one: `owner` also covers Ryan, Nicole and Shannon, and
 * `precon_manager` would hand the sandbox to any future estimator. Jorge is
 * listed twice on purpose — he signs in with either account.
 *
 * This gates the nav item, middleware, and the pages. The real boundary is RLS:
 * all four `bathroom_design*` / `design_materials` tables are keyed to these
 * two auth uids via `is_design_studio_owner()`, so even a direct API call with
 * someone else's token returns nothing.
 */
export const DESIGN_STUDIO_EMAILS: readonly string[] = [
  "jbetancur@penneyconstructioninc.com",
  "jorgebetancurfx@gmail.com",
];

export function canViewDesignStudio(email: string | null | undefined): boolean {
  if (!email) return false;
  return DESIGN_STUDIO_EMAILS.includes(email.trim().toLowerCase());
}

/**
 * The job board (/board) — the schedule, weather, and health of every active
 * job. Opened up from Jorge's private table to the whole office 8/22 so it
 * can run on the TV in the shop: it's now a role check, not an email
 * allowlist.
 *
 * Field crew are NOT listed and can't reach it — middleware hard-redirects
 * anyone with role `field` to /crew, which is where their schedule already
 * lives. Adding "field" here would do nothing without also changing that
 * redirect.
 */
export const JOB_BOARD_ROLES: readonly string[] = [
  "owner",
  "precon_manager",
  "office_admin",
  "project_manager",
];

export function canViewJobBoard(viewer: AccessViewer): boolean {
  return !!viewer.role && JOB_BOARD_ROLES.includes(viewer.role);
}

/**
 * Who sees company dollars: the Finances Overview (/money), Overhead, and the
 * money side of the board — contract values, pipeline amounts, change-order
 * totals. Owners (Ryan, Shannon, Nicole, Bill, Paul), precon (Jorge), and
 * office admins (Luis, the project coordinator — Jorge's 9/4 call).
 *
 * Its OWN list rather than reusing `ESTIMATE_REVIEW_ROLES`, which it used to
 * borrow: that one also gates contract countersignature, and seeing the books
 * is not the same authority as countersigning a contract. Widening this must
 * not widen that.
 *
 * Everyone else on the board gets the operational view: schedule, crew,
 * weather, field logs, blockers. That is what makes the board safe to leave
 * running on the shop wall — the screen carries no pricing unless someone on
 * this list is driving it.
 */
export const MONEY_VIEWER_ROLES: readonly string[] = [
  "owner",
  "precon_manager",
  "office_admin",
];

export function canSeeBoardMoney(role: UserRole | string | null | undefined): boolean {
  return !!role && MONEY_VIEWER_ROLES.includes(role);
}

/**
 * PMs who run their own jobs hands-on: correct a client invoice, credit it,
 * match a recorded payment to it, open and edit a bill or receipt, and work
 * the estimate and bids on jobs assigned to them (Jorge, 12/23: "project
 * managers will be able to do anything in their projects"). Names, not the role, because the warehouse
 * manager is a `project_manager` too. Company books, payroll and recording
 * new payments stay with MONEY_VIEWER_ROLES.
 *
 * Keep in step with the SQL `finance_internal.can_manage_client_billing()`,
 * which is the real gate, and CLIENT_BILLING_PMS in the Penney MCP.
 */
export const CLIENT_BILLING_PM_EMAILS: readonly string[] = [
  "manderson@penneyconstructioninc.com",
  "hclick@penneyconstructioninc.com",
];

export function canManageClientBilling(viewer: {
  role?: UserRole | string | null;
  email?: string | null;
} | null | undefined): boolean {
  if (!viewer?.role) return false;
  if (MONEY_VIEWER_ROLES.includes(viewer.role)) return true;
  return viewer.role === "project_manager"
    && CLIENT_BILLING_PM_EMAILS.includes(viewer.email?.trim().toLowerCase() ?? "");
}

/** One bill or receipt. Never /spent itself or /spent/review, which are company-wide. */
const SINGLE_BILL_PATH = /^\/spent\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/?$/i;

/**
 * Who may RUN a single job's financial review and prepare its closeout:
 * the money viewers plus project managers (Milton audits his jobs, 12/17).
 * Deliberately one job at a time: PMs still don't get /finances or the
 * company-wide books, and approving a forecast or final audit stays
 * owner + precon in /api/finance-audit. The DB gate job_review_require_actor
 * carries the same list.
 */
export const JOB_AUDIT_ROLES: readonly string[] = [
  ...MONEY_VIEWER_ROLES,
  "project_manager",
];

/**
 * PMs who may close their own assigned jobs through the Penney MCP (Jorge,
 * 12/30). Closing only: forecasts and reopening stay owner + precon. Keep in
 * step with append_project_finance_record(), the real gate.
 */
export const JOB_CLOSER_PM_EMAILS: readonly string[] = [
  "manderson@penneyconstructioninc.com",
];

export function canCloseOwnJob(
  viewer: { id: string; role?: UserRole | string | null; email?: string | null },
  assignedPm: string | null | undefined,
): boolean {
  return viewer.role === "project_manager"
    && !!assignedPm && assignedPm === viewer.id
    && JOB_CLOSER_PM_EMAILS.includes(viewer.email?.trim().toLowerCase() ?? "");
}

export function canRunJobAudit(role: UserRole | string | null | undefined): boolean {
  return !!role && JOB_AUDIT_ROLES.includes(role);
}

/**
 * Owners (Ryan, Shannon, Nicole) and precon (Jorge). PMs, office admins, and
 * field are out. Used for contract countersignature — the proposal review
 * queue this originally gated was removed 7/30 when Jorge started sending
 * proposals to clients directly.
 */
export const ESTIMATE_REVIEW_ROLES: readonly string[] = [
  "owner",
  "precon_manager",
];

export function canReviewEstimates(role: UserRole | string | null | undefined): boolean {
  return !!role && ESTIMATE_REVIEW_ROLES.includes(role);
}

/**
 * Who may see office-team pay (any employee linked to a non-field profile):
 * owners + precon + office admins — Ryan, Shannon, Nicole, Jorge, and Luis
 * (project coordinator, added 9/4 with the rest of his money access).
 * Field-crew rates are not restricted; everyone always sees their own rate.
 * People on HIDDEN_PAY_EMAILS below are stricter still — masked even for
 * these roles, so Howie's pay stays hidden from this list too.
 */
export const OFFICE_RATE_VIEWER_ROLES: readonly string[] = [
  "owner",
  "precon_manager",
  "office_admin",
];

export function canViewOfficeRates(role: UserRole | string | null | undefined): boolean {
  return !!role && OFFICE_RATE_VIEWER_ROLES.includes(role);
}

/**
 * People whose pay is hidden from EVERYONE in the app — owners, precon,
 * payroll viewers, and the person themselves included. Jorge's 8/12 request:
 * take Howie's pay off the crew screens, nobody should see it. Stricter than
 * the office-rate protection above (which still shows those rates to owners
 * + precon).
 *
 * Matched against BOTH `profiles.email` and `employees.email` inside
 * getRateVisibility, so an unlinked row still hides. Hours stay visible
 * everywhere (payroll still needs them) — only rate, per-person cost, and
 * earnings go. Blended multi-worker totals (project labor, today's burn)
 * still include their cost; per-person rows never do, and displayed payroll
 * totals are rebuilt from visible rows so the hidden pay can't be backed out.
 *
 * Note: the rate also becomes read-only in the app for everyone (the edit
 * forms hold the masked empty value, so writes are dropped to avoid wiping
 * the real rate). Change it in the database directly if it ever changes.
 */
export const HIDDEN_PAY_EMAILS: readonly string[] = [
  "hclick@penneyconstructioninc.com",
];

export function isHiddenPayEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return HIDDEN_PAY_EMAILS.includes(email.trim().toLowerCase());
}

/**
 * Who can add, replace or remove warehouse item photos (Rick's 9/23 spec:
 * "staff can view; warehouse/admin roles can upload, replace or delete").
 * There is no warehouse ROLE — Rick is a `project_manager` whose employee
 * title is "Warehouse Manager/Runner" — so warehouse staff are recognized by
 * title, the same pattern the crew layout uses to give the runner his
 * Warehouse tab. Admin = owner, precon, office admin.
 *
 * Keep in step with the SQL `can_manage_warehouse()` function: that is the
 * real gate (warehouse-photos storage policies + the photo-column trigger on
 * warehouse_items). This check only decides whether the buttons show and
 * lets the server actions refuse early with a clear message.
 */
export const WAREHOUSE_ADMIN_ROLES: readonly string[] = [
  "owner",
  "precon_manager",
  "office_admin",
];

export const WAREHOUSE_STAFF_TITLE = /warehouse|runner/i;

export function canManageWarehouse(viewer: {
  role?: UserRole | string | null;
  employeeTitle?: string | null;
  employeeActive?: boolean;
}): boolean {
  if (viewer.role && WAREHOUSE_ADMIN_ROLES.includes(viewer.role)) return true;
  return (
    viewer.employeeActive !== false &&
    WAREHOUSE_STAFF_TITLE.test(viewer.employeeTitle ?? "")
  );
}

/** Effective (impersonation-aware) identity for path checks. */
export interface AccessViewer {
  role?: UserRole | string | null;
  email?: string | null;
}

/** Roles whose project lists are scoped to their own assignments. */
export function isProjectScopedRole(role: UserRole | string | null | undefined): boolean {
  return role === "project_manager";
}

export function canAccessPath(
  viewer: AccessViewer,
  pathname: string,
): boolean {
  if (pathname === "/command-center/inquiries" || pathname.startsWith("/command-center/inquiries/")) {
    return canManageWebsiteInquiries(viewer.email);
  }
  if (pathname === "/marketing" || pathname.startsWith("/marketing/")) {
    return canManageMarketing(viewer.role);
  }
  // Hides the menu entries from anyone not testing the new ordering pages.
  if (isTalkToOrderPath(pathname) && !canUseTalkToOrder(viewer.email)) return false;
  if (pathname === "/command-center/my-time" || pathname.startsWith("/command-center/my-time/")) {
    return viewer.role === "project_manager";
  }
  if (pathname === "/ceo" || pathname.startsWith("/ceo/")) {
    return canViewCeoDashboard(viewer.email);
  }
  if (pathname === "/eos" || pathname.startsWith("/eos/")) {
    return viewer.role !== "project_manager" && canViewEos(viewer.email);
  }
  if (pathname === "/design" || pathname.startsWith("/design/")) {
    return canViewDesignStudio(viewer.email);
  }
  // Jorge-only sections (Agent Crew, estimating, meetings/walkthroughs,
  // hiring) — email allowlist, checked before the role rules so it applies
  // to owners and office alike.
  if (isJorgeOnlyPath(pathname)) {
    return isJorge(viewer.email);
  }
  if (pathname === "/board" || pathname.startsWith("/board/")) {
    return canViewJobBoard(viewer);
  }
  // The Finances area's front door and Overview tab — same dollars line as
  // the board money gate. /spent, /payments, /week keep their own gates.
  if (pathname === "/finances" || pathname.startsWith("/finances/") || pathname === "/money") {
    return canSeeBoardMoney(viewer.role);
  }
  if (!isProjectScopedRole(viewer.role)) return true;
  if (PM_BLOCKED_PROJECT_SUBPAGES.test(pathname)) return canManageClientBilling(viewer);
  if (SINGLE_BILL_PATH.test(pathname)) return canManageClientBilling(viewer);
  return !PM_BLOCKED_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
}
