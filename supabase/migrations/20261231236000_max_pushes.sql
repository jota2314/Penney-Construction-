-- What Max keeps after until it is done. Who he asks is never stored: it is always the job's project manager of that moment. Office logins can't read it.
create table if not exists public.max_pushes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  kind text not null default 'ask' check (kind in ('ask', 'send_change_order')),
  change_order_id uuid references public.change_orders(id) on delete cascade,
  goal text not null,
  ask text not null,
  why text not null default '',
  status text not null default 'open' check (status in ('open', 'sending', 'done', 'no', 'stuck', 'dropped')),
  answer text,
  tries int not null default 0,
  next_on date not null default ((now() at time zone 'America/New_York')::date),
  call_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind <> 'send_change_order' or change_order_id is not null)
);
create unique index if not exists max_pushes_one_per_change_order on public.max_pushes (change_order_id) where status in ('open', 'sending', 'no', 'stuck');
create index if not exists max_pushes_open on public.max_pushes (next_on) where status = 'open';
alter table public.max_pushes enable row level security;
revoke all on public.max_pushes from anon, authenticated;
-- Somebody on the job he may offer to email, checked against the job's own records before it is saved.
alter table public.max_pushes add column if not exists to_name text, add column if not exists to_email text;
