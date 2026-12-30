-- Rick can go get something that is already on a job. Additive.
-- from_project_id: this line is picked up at that job, not at the shop or a store.
-- to_shop: the whole order comes back to the Penney shop instead of going to a job.
alter table public.material_order_items
  add column if not exists from_project_id uuid references public.projects(id) on delete set null;
alter table public.material_orders
  add column if not exists to_shop boolean not null default false;

comment on column public.material_order_items.from_project_id is
  'The job Rick picks this up at. item_id stays null on these lines, so loading one never touches the shop count.';
comment on column public.material_orders.to_shop is
  'True when everything on the order comes back to the Penney shop. project_id is then the job it is coming from.';
