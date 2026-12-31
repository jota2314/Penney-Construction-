-- What the phone agent wants on somebody's screen while they talk. Only the server writes it.
-- The person's own open app sees the row, takes it once, and does it under their own sign-in.
create table if not exists public.robot_from_phone (
  id uuid primary key default gen_random_uuid(),
  for_ids uuid[] not null,
  call_id uuid,
  kind text not null check (kind in ('open', 'work')),
  href text,
  words text,
  created_at timestamptz not null default now(),
  taken_at timestamptz,
  taken_by uuid,
  ended_at timestamptz,
  result text
);
create index if not exists robot_from_phone_new on public.robot_from_phone (created_at desc);
alter table public.robot_from_phone enable row level security;
revoke all on public.robot_from_phone from anon, authenticated;
grant select on public.robot_from_phone to authenticated;
create policy robot_from_phone_mine on public.robot_from_phone for select to authenticated using ((select auth.uid()) = any (for_ids));

create or replace function public.take_from_phone(p_id uuid) returns boolean
language sql security definer set search_path = '' as $$
  with t as (
    update public.robot_from_phone set taken_at = now(), taken_by = auth.uid()
    where id = p_id and auth.uid() = any (for_ids) and taken_at is null and created_at > now() - interval '15 seconds'
    returning 1
  ) select exists (select 1 from t);
$$;
create or replace function public.end_from_phone(p_id uuid, p_result text) returns void
language sql security definer set search_path = '' as $$
  update public.robot_from_phone set ended_at = now(), result = left(p_result, 1000)
  where id = p_id and taken_by = auth.uid() and ended_at is null;
$$;
revoke all on function public.take_from_phone(uuid) from public, anon;
revoke all on function public.end_from_phone(uuid, text) from public, anon;
grant execute on function public.take_from_phone(uuid) to authenticated;
grant execute on function public.end_from_phone(uuid, text) to authenticated;

alter publication supabase_realtime add table public.robot_from_phone;
