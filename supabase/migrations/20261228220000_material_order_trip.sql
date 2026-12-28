-- Order tracking and Rick's route. Additive: when he left, when he should get
-- there, when it was dropped off, plus one more kind of phone notice.
alter table public.material_orders
  add column if not exists out_at timestamptz,
  add column if not exists eta_at timestamptz,
  add column if not exists delivered_at timestamptz;

-- Add 'material_order_out' to whatever sources are allowed today.
do $$
declare c record;
begin
  select conname, pg_get_constraintdef(oid) as def into c
  from pg_constraint
  where conrelid = 'public.app_notifications'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) like '%material_order_ready%';
  if c.conname is not null and c.def not like '%material_order_out%' then
    execute format('alter table public.app_notifications drop constraint %I', c.conname);
    execute format('alter table public.app_notifications add constraint %I %s', c.conname,
      replace(c.def, '''material_order_ready''::text', '''material_order_ready''::text, ''material_order_out''::text'));
  end if;
end $$;
