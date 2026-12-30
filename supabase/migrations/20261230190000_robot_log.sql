-- What the assistant in the app was asked and what it did, for whom and when.
-- said: one request (the daily limit counts these). did: it ran. declined: the person cancelled the card.
-- Written as the signed-in person. Everyone reads their own; owners and Jorge (precon) read all. Nobody edits or deletes.
create table if not exists public.robot_log (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('said', 'did', 'declined')),
  tool text check (length(tool) <= 80),
  words text not null check (length(words) <= 2000),
  ok boolean not null default true,
  tapped boolean not null default false
);
create index if not exists robot_log_mine on public.robot_log (user_id, kind, at desc);
alter table public.robot_log enable row level security;
revoke all on public.robot_log from anon;
revoke all on public.robot_log from authenticated;
grant select, insert on public.robot_log to authenticated;
drop policy if exists robot_log_add on public.robot_log;
create policy robot_log_add on public.robot_log for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists robot_log_read on public.robot_log;
create policy robot_log_read on public.robot_log for select to authenticated
  using (user_id = (select auth.uid()) or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role::text in ('owner', 'precon_manager')));
