-- Talk to Order + Rick's Run. Additive: new nullable columns and one function.

alter table public.material_orders
  add column if not exists drop_off text,
  add column if not exists spoken_text text;

alter table public.material_order_items
  add column if not exists kind text,
  add column if not exists store_name text,
  add column if not exists catalog_item_id uuid references public.warehouse_items(id) on delete set null,
  add column if not exists photo_path text,
  add column if not exists run_status text check (run_status in ('loaded', 'short')),
  add column if not exists run_at timestamptz,
  add column if not exists run_by_name text;

comment on column public.material_order_items.item_id is
  'Set only when the line comes off our shelf (loading it deducts stock). Lines bought at a store leave it null.';
comment on column public.material_order_items.catalog_item_id is
  'The catalog item a bought line matches, for its picture only. Never deducts stock.';

-- Check one line on or off the truck. Loading a shelf line deducts stock and
-- writes the ledger; undoing it puts back exactly what was taken. The shelf
-- count can be wrong while Rick is holding the item, so a low count is floored
-- at zero, never an error. The order is 'ready' once no line is left open.
create or replace function public.material_run_mark_line(
  p_line_id uuid,
  p_status text,
  p_performed_by_name text default null
) returns void
language plpgsql
set search_path = public
as $$
declare
  v_order_id uuid;
  v_order public.material_orders%rowtype;
  v_line public.material_order_items%rowtype;
  v_on_hand numeric;
  v_delta numeric;
  v_open integer;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if p_status is not null and p_status not in ('loaded', 'short') then
    raise exception 'Unknown status %', p_status;
  end if;

  select order_id into v_order_id from public.material_order_items where id = p_line_id;
  if v_order_id is null then raise exception 'Order line not found'; end if;

  -- Order first, then line: the same lock order as warehouse_fulfill_material_order.
  select * into v_order from public.material_orders where id = v_order_id for update;
  if v_order.status not in ('approved', 'ready') then
    raise exception 'Order is %, so it cannot be loaded', v_order.status;
  end if;
  select * into v_line from public.material_order_items where id = p_line_id for update;
  if v_line.run_status is not distinct from p_status then return; end if;
  if v_line.run_status is null and v_line.quantity_fulfilled > 0 then
    raise exception 'This line was already picked';
  end if;

  if v_line.item_id is not null and (p_status = 'loaded' or v_line.run_status = 'loaded') then
    select quantity_on_hand into v_on_hand
    from public.warehouse_items where id = v_line.item_id for update;

    if p_status = 'loaded' then
      v_delta := -least(v_line.quantity, greatest(v_on_hand, 0));
    else
      -- Whatever this line still has out is what goes back on the shelf.
      select -sum(quantity_change) into v_delta
      from public.warehouse_transactions
      where order_id = v_order_id and item_id = v_line.item_id
        and type = 'order_fulfillment'
        and notes = 'Order ' || v_order.order_number || ' line ' || v_line.id;
      v_delta := coalesce(v_delta, 0);
    end if;

    if v_delta <> 0 then
      update public.warehouse_items
      set quantity_on_hand = quantity_on_hand + v_delta, updated_at = now()
      where id = v_line.item_id
      returning quantity_on_hand into v_on_hand;

      insert into public.warehouse_transactions (
        item_id, type, quantity_change, quantity_after, project_id, order_id,
        notes, performed_by, performed_by_name
      ) values (
        v_line.item_id, 'order_fulfillment', v_delta, v_on_hand, v_order.project_id, v_order.id,
        'Order ' || v_order.order_number || ' line ' || v_line.id, auth.uid(), p_performed_by_name
      );
    end if;
  end if;

  update public.material_order_items
  set run_status = p_status,
      run_at = case when p_status is null then null else now() end,
      run_by_name = case when p_status is null then null else p_performed_by_name end,
      quantity_fulfilled = case when p_status = 'loaded' then quantity else 0 end
  where id = p_line_id;

  select count(*) into v_open
  from public.material_order_items where order_id = v_order_id and run_status is null;

  update public.material_orders
  set status = case when v_open = 0 then 'ready' else 'approved' end,
      fulfilled_by = case when v_open = 0 then auth.uid() else null end,
      fulfilled_at = case when v_open = 0 then now() else null end
  where id = v_order_id;
end;
$$;

revoke all on function public.material_run_mark_line(uuid, text, text) from public, anon;
grant execute on function public.material_run_mark_line(uuid, text, text) to authenticated;
