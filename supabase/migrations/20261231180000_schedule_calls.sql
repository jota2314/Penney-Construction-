-- Phone calls the scheduling agent makes. Service role only: no policies on purpose.
create table if not exists public.schedule_calls (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- One call per person per slot, so two overlapping runs cannot ring somebody twice.
  slot text not null,
  person_key text not null,
  person_name text not null,
  role text not null,
  work_date date not null,
  why text not null default '',
  items jsonb not null default '[]'::jsonb,
  brief text not null default '',
  -- planned, calling, talking, done, no_answer, failed
  status text not null default 'planned',
  outcome text,
  call_sid text,
  notes jsonb not null default '[]'::jsonb,
  transcript jsonb not null default '[]'::jsonb,
  detail text,
  unique (slot, person_key)
);
create index if not exists schedule_calls_created_idx on public.schedule_calls (created_at desc);
alter table public.schedule_calls enable row level security;
