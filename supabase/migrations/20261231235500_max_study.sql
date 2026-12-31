-- One row per weekday: what Max found when he studied the business. Written by the helper on Jorge's computer, read by the call line. Office logins can't read it.
create table if not exists public.max_study (
  id uuid primary key default gen_random_uuid(),
  day date not null unique,
  status text not null default 'new' check (status in ('new', 'working', 'done', 'failed')),
  today jsonb not null default '[]'::jsonb,
  owed jsonb not null default '[]'::jsonb,
  knows jsonb not null default '[]'::jsonb,
  question text,
  learned int not null default 0,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  called_at timestamptz
);
alter table public.max_study enable row level security;
revoke all on public.max_study from anon, authenticated;
