-- Building permits per job, kept current from the town portal notices that
-- already land in the team mailboxes (OpenGov, PermitLink). A row is opened
-- automatically when a contract locks (status to_file) and adopted by the
-- first portal notice for that address.

create table if not exists public.project_permits (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete set null,
  municipality text,
  portal text not null default 'manual' check (portal in ('opengov', 'permitlink', 'manual')),
  record_number text,
  permit_type text,
  address text,
  status text not null default 'to_file'
    check (status in ('to_file', 'submitted', 'in_review', 'payment_due', 'issued', 'inspections', 'not_required')),
  needs_action boolean not null default false,
  action_note text,
  submitted_at timestamptz,
  issued_at timestamptz,
  last_event text,
  last_event_at timestamptz,
  estimated_cost numeric(12, 2),
  fee_estimate numeric(12, 2),
  fee_basis text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists project_permits_portal_record_key
  on public.project_permits (portal, record_number) where record_number is not null;
create index if not exists project_permits_project_idx on public.project_permits (project_id);

create table if not exists public.project_permit_events (
  id uuid primary key default gen_random_uuid(),
  permit_id uuid not null references public.project_permits(id) on delete cascade,
  inbox_email_id uuid unique references public.inbox_emails(id) on delete set null,
  event text not null,
  detail text,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists project_permit_events_permit_idx on public.project_permit_events (permit_id, occurred_at);

alter table public.project_permits enable row level security;
alter table public.project_permit_events enable row level security;

drop policy if exists "project_permits_read" on public.project_permits;
create policy "project_permits_read" on public.project_permits for select to authenticated using (true);
drop policy if exists "project_permit_events_read" on public.project_permit_events;
create policy "project_permit_events_read" on public.project_permit_events for select to authenticated using (true);
-- Writes go through the service role (cron sync, signing hook, server actions).
