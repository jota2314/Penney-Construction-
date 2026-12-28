-- Tomorrow's schedule: every evening the app proposes the next work day for
-- each active job from the EODs, the PM says yes or changes it, and the office
-- gets one email.
--
-- app_settings.tomorrow_schedule_mode turns it on:
--   missing or 'off'  nothing runs
--   'jorge'           everything goes to Jorge only and answers do not touch the board
--   'team'            live
create table if not exists public.schedule_checkins (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  work_date date not null,
  pm_profile_id uuid references public.profiles(id) on delete set null,
  -- What the agent suggested: {status, work, people[], why}
  proposal jsonb not null,
  -- Who the board already had on the job that day, to work out what changed.
  before_people jsonb not null default '[]'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'no_work')),
  -- The PM's answer: {work, people[]}
  final_plan jsonb,
  answered_by uuid references public.profiles(id) on delete set null,
  answered_at timestamptz,
  -- The board row written for work nobody was named on (an inspection, a delivery).
  board_phase_id uuid references public.schedule_phases(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, work_date)
);
create index if not exists schedule_checkins_work_date_idx on public.schedule_checkins (work_date);

-- One row per evening step, so a cron that fires twice still sends once.
create table if not exists public.schedule_checkin_runs (
  work_date date not null,
  step text not null check (step in ('ask', 'remind', 'office')),
  created_at timestamptz not null default now(),
  primary key (work_date, step)
);

-- Server only: the app reads and writes these with the service role after its
-- own role checks. RLS on with no policies closes the public API.
alter table public.schedule_checkins enable row level security;
alter table public.schedule_checkin_runs enable row level security;
revoke all on public.schedule_checkins, public.schedule_checkin_runs from anon, authenticated;
grant select, insert, update, delete on public.schedule_checkins, public.schedule_checkin_runs to service_role;

alter table public.app_notifications drop constraint if exists app_notifications_source_type_check;
alter table public.app_notifications add constraint app_notifications_source_type_check check (
  source_type = any (array[
    'company_post', 'daily_log', 'project_update', 'feed_comment', 'field_invoice', 'client_payment',
    'bill_pay_approval', 'phone_line', 'contract_signed', 'spend_help', 'sub_schedule', 'material_return',
    'material_order', 'material_order_ready', 'material_order_rejected', 'sub_signup', 'sub_field',
    'sub_invoice', 'sub_agreement', 'sub_digest', 'website_inquiry', 'website_inquiry_overdue',
    'schedule_checkin'
  ]::text[])
);
