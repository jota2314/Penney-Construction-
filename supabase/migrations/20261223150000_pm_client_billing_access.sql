-- Milton and Howie bill their own jobs (Jorge, 12/23/26).
--
-- The app let a PM create and send a client invoice but refused to correct it,
-- credit it, or match a recorded payment to it. These two named PMs now pass
-- the same gate as the office. A name list, not the project_manager role,
-- because the warehouse manager carries that role too.
-- Keep in step with CLIENT_BILLING_PM_EMAILS in src/lib/auth/role-access.ts.
create or replace function finance_internal.can_manage_client_billing(p_actor_id uuid)
returns boolean
language sql
stable
set search_path to ''
as $$
  select exists (
    select 1 from public.profiles
    where id = p_actor_id
      and (role in ('owner','office_admin','precon_manager')
        or (role = 'project_manager' and lower(btrim(email)) in (
          'manderson@penneyconstructioninc.com',
          'hclick@penneyconstructioninc.com')))
  )
$$;
revoke all on function finance_internal.can_manage_client_billing(uuid) from public, anon, authenticated;

create or replace function finance_internal.require_actor(p_actor_id uuid)
returns void
language plpgsql
set search_path to ''
as $$
begin
  if not finance_internal.can_manage_client_billing(p_actor_id) then
    raise exception 'You do not have access to client billing.';
  end if;
end;
$$;

-- apply_receipt carries its own copy of the role list. Swap only that check and
-- leave every payment rule in the function exactly as it is.
do $do$
declare
  v_def text := pg_get_functiondef('finance_internal.apply_receipt(uuid,uuid,uuid,uuid)'::regprocedure);
  v_new text;
begin
  v_new := regexp_replace(v_def,
    'if p_actor_id is null or not exists\s*\(\s*select 1 from (public\.)?profiles where id\s*=\s*p_actor_id and role in \(''owner'',\s*''office_admin'',\s*''precon_manager''\)\s*\) then',
    'if not finance_internal.can_manage_client_billing(p_actor_id) then');
  if v_new = v_def then
    raise exception 'apply_receipt access check not found; nothing changed.';
  end if;
  execute v_new;
end
$do$;

-- Extra clients on a job can be copied on its invoices. Off for the contacts
-- already linked (one is a public adjuster); the Add client form turns it on.
alter table public.project_customers
  add column if not exists cc_invoices boolean not null default false;
comment on column public.project_customers.cc_invoices is
  'Copy this extra client on the job''s client invoices and reminders.';
