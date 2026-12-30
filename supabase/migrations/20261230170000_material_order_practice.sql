-- Practice material orders. Additive.
-- test_for: only this person sees the order and gets its alerts, so somebody can
-- walk through Rick's side without anything reaching Rick.
alter table public.material_orders
  add column if not exists test_for uuid references public.profiles(id) on delete cascade;
comment on column public.material_orders.test_for is
  'Practice order. Seen by, and alerts sent to, this person only. Null on every real order.';

drop policy if exists "practice orders stay with their owner" on public.material_orders;
create policy "practice orders stay with their owner" on public.material_orders
  as restrictive for all to authenticated
  using (test_for is null or test_for = (select auth.uid()))
  with check (test_for is null or test_for = (select auth.uid()));
