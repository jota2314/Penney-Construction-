/**
 * A job's cost budget: base estimate lines plus APPROVED change orders, once.
 *
 * Every change order, draft and void included, also writes a cost line into
 * the estimate. Adding change_orders.cost_impact on top of all the lines
 * counts each approved one twice and lets unapproved ones into the budget.
 * get_project_financials (SQL) and workspace-data.ts follow the same rule.
 */
export function approvedBudgetCost(
  lines: { budgeted_cost: number | string | null; change_order_id?: string | null; is_section_header?: boolean | null }[],
  changeOrders: { status: string; cost_impact: number | string | null }[],
): number {
  const base = lines
    .filter((l) => !l.is_section_header && !l.change_order_id)
    .reduce((s, l) => s + Math.round((Number(l.budgeted_cost) || 0) * 100), 0);
  const approved = changeOrders
    .filter((co) => co.status === "approved")
    .reduce((s, co) => s + Math.round((Number(co.cost_impact) || 0) * 100), 0);
  return (base + approved) / 100;
}
