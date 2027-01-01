-- Max gets the quotes: he emails the sub with the project manager on copy, keeps after it, and asks the project manager to award.
alter table public.max_pushes drop constraint if exists max_pushes_kind_check;
alter table public.max_pushes add constraint max_pushes_kind_check check (kind in ('ask', 'send_change_order', 'get_quote', 'ask_sub', 'award'));
alter table public.max_pushes
  add column if not exists subcontractor_id uuid references public.subcontractors(id) on delete cascade,
  add column if not exists trade text,
  add column if not exists words text,
  add column if not exists file_ids uuid[] not null default '{}',
  add column if not exists quote_id uuid references public.quote_requests(id) on delete set null,
  add column if not exists thread_id text,
  add column if not exists sent_at timestamptz,
  add column if not exists first_sent_at timestamptz;
alter table public.max_pushes drop constraint if exists max_pushes_sub_check;
alter table public.max_pushes add constraint max_pushes_sub_check check (kind not in ('get_quote', 'ask_sub') or (subcontractor_id is not null and words is not null));
create unique index if not exists max_pushes_one_quote_ask on public.max_pushes (project_id, subcontractor_id, lower(trade)) where kind = 'get_quote' and status in ('open', 'sending', 'no', 'stuck');
create unique index if not exists max_pushes_one_award on public.max_pushes (quote_id) where kind = 'award' and status in ('open', 'sending', 'no', 'stuck');
-- What he found on every job that day.
alter table public.max_study add column if not exists jobs jsonb not null default '[]';

-- Everything the app knows about each job that matters for what is missing, one row a job. Only the server reads it.
create or replace function public.max_job_sheet() returns table (project_id uuid, job text, sheet jsonb)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, jsonb_strip_nulls(jsonb_build_object(
    'status', p.status, 'pm', (select full_name from profiles where id = p.assigned_pm), 'city', p.city, 'signed', p.contract_client_signed_at is not null or p.contract_locked_at is not null,
    'lines', (select jsonb_agg(jsonb_build_object('what', left(l.description, 70), 'trade', l.trade, 'cost', round(coalesce(l.cost, l.total_cost, 0)), 'allowance', nullif(l.is_allowance, false), 'awarded', nullif(l.awarded_subcontractor_id is not null or l.awarded_bid_id is not null, false), 'closed', nullif(l.closed_at is not null, false), 'co', (select c.change_order_number || ' ' || c.status from change_orders c where c.id = l.change_order_id)) order by l.sort_order)
      from estimate_line_items l where l.estimate_id = current_estimate_id(p.id) and not coalesce(l.is_section_header, false) and coalesce(l.cost, l.total_cost, 0) >= 500),
    'quotes', (select jsonb_agg(jsonb_build_object('id', q.id, 'sub_id', q.subcontractor_id, 'sub', q.subcontractor_name, 'trade', q.trade, 'amount', q.amount, 'status', q.status, 'on', q.created_at::date, 'scope', left(q.scope_description, 160)) order by q.created_at)
      from quote_requests q where q.project_id = p.id and q.status <> 'declined' and coalesce(q.document_type, 'quote') not in ('invoice', 'receipt', 'statement')),
    'subs', (select jsonb_agg(jsonb_build_object('sub_id', s.id, 'sub', s.company_name, 'trades', s.trades, 'price', x.contract_amount)) from project_subcontractors x join subcontractors s on s.id = x.subcontractor_id where x.project_id = p.id),
    'bills', (select jsonb_agg(b) from (select jsonb_build_object('vendor', i.vendor_name, 'trade', max(i.trade), 'total', round(sum(i.amount)), 'last', max(i.invoice_date)) b from invoices i where i.project_id = p.id and i.duplicate_of_id is null group by i.vendor_name order by sum(i.amount) desc limit 25) t),
    'next', (select jsonb_agg(t.b) from (select jsonb_build_object('day', h.start_date, 'to', nullif(h.end_date, h.start_date), 'what', left(h.name, 90), 'sub', (select string_agg(company_name, ', ') from subcontractors where id = any(h.assigned_sub_ids)), 'sub_ids', nullif(h.assigned_sub_ids, '{}'), 'confirmed', h.is_confirmed) b from schedule_phases h where h.project_id = p.id and h.status <> 'completed' and coalesce(h.end_date, h.start_date) >= (now() at time zone 'America/New_York')::date order by h.start_date limit 20) t),
    'logs', (select jsonb_agg(t.b) from (select left(d.created_at::date || ' ' || d.text, 350) b from daily_logs d where d.project_id = p.id and coalesce(d.text, '') <> '' order by d.created_at desc limit 5) t),
    'change_orders', (select jsonb_agg(jsonb_build_object('id', c.id, 'n', c.change_order_number, 'title', left(c.title, 80), 'status', c.status, 'price', c.price_impact, 'sent', c.sent_to_client_at::date, 'signed', c.client_signed_at::date)) from change_orders c where c.project_id = p.id and c.status in ('draft', 'submitted')),
    'permits', (select jsonb_agg(jsonb_build_object('type', t.permit_type, 'status', t.status, 'needs', t.action_note, 'issued', t.issued_at::date)) from project_permits t where t.project_id = p.id),
    'picks_to_order', (select jsonb_agg(t.b) from (select jsonb_build_object('item', left(i.name, 60), 'stage', i.stage) b from selection_items i where i.project_id = p.id and i.ordered_at is null and i.delivered_at is null limit 15) t),
    'drawings', (select jsonb_agg(t.b) from (select jsonb_build_object('id', f.id, 'name', f.filename, 'on', f.created_at::date) b from project_files f where f.project_id = p.id and f.category = 'construction_drawings'
        and not exists (select 1 from project_file_overrides o where o.project_id = p.id and o.superseded_at is not null and o.file_key = lower(f.filename) || '|' || f.size) order by f.created_at desc limit 6) t),
    'mail', (select jsonb_agg(t.b) from (select jsonb_build_object('on', e.date::date, 'from', e.from_name, 'subject', left(e.subject, 80), 'says', left(e.snippet, 160)) b from inbox_emails e where e.project_id = p.id order by e.date desc limit 6) t)
  ))
  from projects p
  where not coalesce(p.is_overhead, false) and p.name !~* '\m(test|sample)\M'
    and (p.status::text in ('contracted', 'in_progress') or (p.status::text in ('estimating', 'proposal_sent', 'lead') and greatest(p.updated_at, (select max(date) from inbox_emails e where e.project_id = p.id)) > now() - interval '30 days'))
  order by (p.status::text in ('contracted', 'in_progress')) desc, p.project_number
$$;
revoke all on function public.max_job_sheet() from public, anon, authenticated;
grant execute on function public.max_job_sheet() to service_role;

-- Subs we have really worked with or had a price from. The only ones he may write to by himself.
create or replace function public.max_known_subs() returns table (id uuid, name text, contact text, trades text[], jobs bigint, last date)
language sql stable security definer set search_path = public as $$
  select * from (select s.id, s.company_name, s.contact_name, s.trades,
    (select count(distinct x) from (select i.project_id x from invoices i where i.subcontractor_id = s.id union select q.project_id from quote_requests q where q.subcontractor_id = s.id and q.status in ('accepted', 'approved', 'received')) j),
    greatest((select max(i.invoice_date) from invoices i where i.subcontractor_id = s.id), (select max(q.created_at)::date from quote_requests q where q.subcontractor_id = s.id))
  from subcontractors s where s.is_active and s.email ~* '^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$') t(id, name, contact, trades, jobs, last) where t.last is not null
$$;
revoke all on function public.max_known_subs() from public, anon, authenticated;
grant execute on function public.max_known_subs() to service_role;
