-- Work Jorge gives Max on the phone for Claude Code on his own computer. Only the server and the helper on that computer touch these.
create table if not exists public.computer_work (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null,
  for_id uuid not null,
  words text not null,
  resume text,
  yes_to uuid references public.computer_work(id),
  status text not null default 'new' check (status in ('new', 'working', 'done', 'needs_yes', 'failed')),
  said text,
  session text,
  created_at timestamptz not null default now(),
  taken_at timestamptz,
  ended_at timestamptz,
  told_at timestamptz
);
create index if not exists computer_work_new on public.computer_work (created_at desc);
create table if not exists public.computer_helper (id text primary key, seen_at timestamptz not null default now());
alter table public.computer_work enable row level security;
alter table public.computer_helper enable row level security;
revoke all on public.computer_work, public.computer_helper from anon, authenticated;
