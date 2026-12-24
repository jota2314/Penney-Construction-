-- get_project_financials counted approved change orders twice: every change
-- order writes its own estimate line (change_order_id set), and cost_impact was
-- then added on top. Draft, void and rejected change orders leaked in too.
-- Budget = base estimate lines + APPROVED change orders, once. Same rule as
-- src/lib/finance/approved-budget.ts and workspace-data.ts.
CREATE OR REPLACE FUNCTION public.get_project_financials(p_project_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  result jsonb;
  v_estimate_id uuid;
BEGIN
  -- The project's current estimate — one rule everywhere (00114).
  v_estimate_id := public.current_estimate_id(p_project_id);

  WITH
  project_data AS (
    SELECT
      COALESCE(p.contract_value, 0) as contract_value,
      COALESCE(p.estimated_value, 0) as estimated_value
    FROM projects p
    WHERE p.id = p_project_id
  ),

  changes AS (
    SELECT
      COUNT(*) as co_count,
      COALESCE(SUM(co.cost_impact), 0) as total_co_cost,
      COALESCE(SUM(co.price_impact), 0) as total_co_price
    FROM change_orders co
    WHERE co.project_id = p_project_id
    AND co.status = 'approved'
  ),

  -- Contract scope only. Always one row, even with no estimate or no lines.
  base_budget AS (
    SELECT
      COALESCE(SUM(COALESCE(eli.total_cost, eli.cost)), 0) as cost,
      COALESCE(SUM(eli.client_price), 0) as price,
      COALESCE(SUM(eli.profit), 0) as profit
    FROM (SELECT 1) one
    LEFT JOIN estimate_line_items eli
      ON v_estimate_id IS NOT NULL
      AND eli.estimate_id = v_estimate_id
      AND eli.change_order_id IS NULL
      AND eli.is_section_header IS NOT TRUE
  ),

  budget AS (
    SELECT
      bb.cost + c.total_co_cost as total_budgeted_cost,
      bb.price + c.total_co_price as total_budgeted_price,
      bb.profit + c.total_co_price - c.total_co_cost as total_budgeted_profit,
      v_estimate_id as estimate_id
    FROM base_budget bb, changes c
  ),

  invoice_totals AS (
    SELECT
      COALESCE(SUM(i.amount), 0) as total_invoiced,
      COALESCE(SUM(CASE WHEN i.payment_status = 'paid' THEN i.paid_amount ELSE 0 END), 0) as total_paid_to_vendors,
      COALESCE(SUM(CASE WHEN i.payment_status = 'unpaid' THEN i.amount ELSE 0 END), 0) as total_unpaid
    FROM invoices i
    WHERE i.project_id = p_project_id
  ),

  labor AS (
    SELECT
      COALESCE(SUM(
        (EXTRACT(EPOCH FROM (te.clock_out - te.clock_in)) / 3600.0
         - COALESCE(te.break_minutes, 0) / 60.0)
        * emp.hourly_rate
      ), 0) as total_labor_cost,
      COALESCE(SUM(
        EXTRACT(EPOCH FROM (te.clock_out - te.clock_in)) / 3600.0
        - COALESCE(te.break_minutes, 0) / 60.0
      ), 0) as total_hours
    FROM time_entries te
    JOIN employees emp ON te.employee_id = emp.id
    WHERE te.project_id = p_project_id
    AND te.clock_out IS NOT NULL
  ),

  payments AS (
    SELECT
      COALESCE(SUM(pr.amount), 0) as total_received,
      COALESCE(SUM(CASE WHEN pr.payment_type = 'deposit' THEN pr.amount ELSE 0 END), 0) as deposit_received,
      COALESCE(SUM(CASE WHEN pr.payment_type IN ('draw', 'progress') THEN pr.amount ELSE 0 END), 0) as draws_received,
      COALESCE(SUM(CASE WHEN pr.payment_type = 'final' THEN pr.amount ELSE 0 END), 0) as final_received
    FROM payments_received pr
    WHERE pr.project_id = p_project_id
  )

  SELECT jsonb_build_object(
    'contract_value', pd.contract_value,
    'estimated_value', pd.estimated_value,
    'adjusted_contract', pd.contract_value + c.total_co_price,

    'budget_cost', b.total_budgeted_cost,
    'budget_price', b.total_budgeted_price,
    'budget_profit', b.total_budgeted_profit,
    'estimate_id', b.estimate_id,

    'actual_invoiced', it.total_invoiced,
    'actual_paid_vendors', it.total_paid_to_vendors,
    'actual_unpaid', it.total_unpaid,
    'actual_labor_cost', l.total_labor_cost,
    'actual_labor_hours', ROUND(l.total_hours::numeric, 1),
    'total_actual_cost', it.total_invoiced + l.total_labor_cost,

    'budget_remaining', b.total_budgeted_cost - (it.total_invoiced + l.total_labor_cost),
    'percent_budget_spent', CASE
      WHEN b.total_budgeted_cost > 0
      THEN ROUND(((it.total_invoiced + l.total_labor_cost) / b.total_budgeted_cost * 100)::numeric, 1)
      ELSE 0
    END,

    'total_payments_received', p.total_received,
    'deposit_received', p.deposit_received,
    'draws_received', p.draws_received,
    'final_received', p.final_received,
    'outstanding_receivable', (pd.contract_value + c.total_co_price) - p.total_received,

    'change_order_count', c.co_count,
    'change_order_cost', c.total_co_cost,
    'change_order_revenue', c.total_co_price,

    'gross_profit', p.total_received - (it.total_paid_to_vendors + l.total_labor_cost),
    -- budget already includes approved change orders; do not add them again.
    'projected_profit', (pd.contract_value + c.total_co_price) - b.total_budgeted_cost,
    'margin_percent', CASE
      WHEN (pd.contract_value + c.total_co_price) > 0
      THEN ROUND((((pd.contract_value + c.total_co_price) - b.total_budgeted_cost)
            / (pd.contract_value + c.total_co_price) * 100)::numeric, 1)
      ELSE 0
    END
  ) INTO result
  FROM project_data pd, budget b, invoice_totals it, labor l, payments p, changes c;

  RETURN result;
END;
$function$;
