-- Bill files live in email-attachments, field-captures or project-files. The
-- snapshot only looked in email-attachments, so bills photographed or uploaded
-- in the app (most of them) read as "original missing" and no job could pass
-- the final audit. Look the file up where it actually is. Same signature and
-- output; only the document_refs lookup for bills and quotes changes.
create or replace function public.job_review_snapshot(p_actor_id uuid,p_project_id uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare v_records jsonb;
begin
 perform public.job_review_require_actor(p_actor_id);
 if not exists(select 1 from public.projects where id=p_project_id) then raise exception 'Project not found'; end if;
 with job_days as (
  select distinct l.author_id,(l.started_at at time zone 'America/New_York')::date work_date from public.daily_logs l
  left join public.schedule_phases p on p.id=l.schedule_phase_id
  where coalesce(l.project_id,p.project_id)=p_project_id and l.kind is distinct from 'post' and l.author_id is not null
 ), document_refs as (
  select coalesce(storage_bucket,'project-files') bucket,storage_path path from public.project_files where project_id=p_project_id
  union select coalesce((select o.bucket_id from storage.objects o where o.bucket_id in ('email-attachments','field-captures','project-files') and o.name=d.attachment_storage_path order by o.bucket_id limit 1),'email-attachments'),d.attachment_storage_path from public.invoices d where d.project_id=p_project_id
  union select coalesce((select o.bucket_id from storage.objects o where o.bucket_id in ('email-attachments','field-captures','project-files') and o.name=d.attachment_storage_path order by o.bucket_id limit 1),'email-attachments'),d.attachment_storage_path from public.quote_requests d where d.project_id=p_project_id
  union select 'daily-log-photos',jsonb_array_elements_text(coalesce(to_jsonb(photo_storage_paths),'[]')) from public.daily_logs where project_id=p_project_id
  union select 'project-files',contract_signed_pdf_path from public.projects where id=p_project_id
 ), inventories as (select 'projects' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.projects t where id=p_project_id) s
union all
select 'invoices' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.invoices t where project_id=p_project_id) s
union all
select 'daily_logs' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.daily_logs t where t.project_id=p_project_id or (t.project_id is null and t.schedule_phase_id in (select id from public.schedule_phases where project_id=p_project_id))) s
union all
select 'field_report_notes' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.field_report_notes t where project_id=p_project_id) s
union all
select 'field_report_photos' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.field_report_photos t where project_id=p_project_id) s
union all
select 'schedule_phases' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.schedule_phases t where project_id=p_project_id) s
union all
select 'project_inspections' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.project_inspections t where project_id=p_project_id) s
union all
select 'project_trade_budgets' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.project_trade_budgets t where project_id=p_project_id) s
union all
select 'time_entries' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.time_entries t where project_id=p_project_id) s
union all
select 'job_ledger_entries' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.job_ledger_entries t where project_id=p_project_id) s
union all
select 'project_subcontractors' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.project_subcontractors t where project_id=p_project_id) s
union all
select 'material_orders' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.material_orders t where project_id=p_project_id) s
union all
select 'material_returns' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.material_returns t where project_id=p_project_id) s
union all
select 'change_orders' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.change_orders t where project_id=p_project_id) s
union all
select 'project_payment_milestones' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.project_payment_milestones t where project_id=p_project_id) s
union all
select 'payments_received' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.payments_received t where project_id=p_project_id) s
union all
select 'todos' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.todos t where project_id=p_project_id) s
union all
select 'project_updates' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.project_updates t where project_id=p_project_id) s
union all
select 'estimates' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.estimates t where project_id=p_project_id) s
union all
select 'project_files' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.project_files t where project_id=p_project_id) s
union all
select 'email_logs' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.email_logs t where project_id=p_project_id) s
union all
select 'client_invoices' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.client_invoices t where project_id=p_project_id) s
union all
select 'bank_transactions' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.bank_transactions t where project_id=p_project_id) s
union all
select 'lines' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.estimate_line_items t where estimate_id in (select id from public.estimates where project_id=p_project_id)) s
union all
select 'quotes' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.quote_requests t where project_id=p_project_id) s
union all
select 'all_day_shifts' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) || jsonb_build_object('project_id',coalesce(t.project_id,p.project_id)) as r from public.daily_logs t left join public.schedule_phases p on p.id=t.schedule_phase_id where t.kind is distinct from 'post' and exists (select 1 from job_days d where d.author_id=t.author_id and d.work_date=(t.started_at at time zone 'America/New_York')::date)) s
union all
select 'employees' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select jsonb_build_object('id',t.id,'profile_id',t.profile_id,'hourly_rate',t.hourly_rate,'first_name',t.first_name,'last_name',t.last_name) as r from public.employees t where profile_id in (select author_id from job_days)) s
union all
select 'rates' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.employee_rate_changes t where employee_id in (select id from public.employees where profile_id in (select author_id from job_days))) s
union all
select 'breaks' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.payroll_adjustments t where exists (select 1 from job_days d where d.author_id=t.profile_id and d.work_date=t.work_date)) s
union all
select 'emails' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select to_jsonb(t) as r from public.inbox_emails t where project_id=p_project_id or matched_project_id=p_project_id) s
union all
select 'billing_history' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select x as r from jsonb_array_elements(public.mcp_get_client_billing(p_actor_id,p_project_id)->'history') x) s
union all
select 'storage_objects' as source, coalesce(jsonb_agg(r order by r->>'id'),'[]'::jsonb) as records from (select jsonb_build_object('id',r.bucket||'/'||r.path,'bucket',r.bucket,'path',r.path,'version',o.version,'etag',o.metadata->>'eTag','size',o.metadata->>'size','updated_at',o.updated_at,'available',o.id is not null) as r from document_refs r left join storage.objects o on o.bucket_id=r.bucket and o.name=r.path where r.path is not null) s)
 select jsonb_object_agg(source,records) into v_records from inventories;
 return jsonb_build_object('as_of',statement_timestamp(),'records',v_records);
end; $$;
