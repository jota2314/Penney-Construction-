-- Closeout tools for the job's own PM (Jorge, 12/30):
-- 1. hours already billed by a sub, 2. match a sub's bills to the accepted
-- quote, 3. add the month's overhead to a job that closed before it was in.

alter table public.job_review_evidence drop constraint job_review_evidence_classification_check;
alter table public.job_review_evidence add constraint job_review_evidence_classification_check
 check (classification in ('allocation_question','verified_cost','question','sub_labor'));

create table public.job_review_quote_matches (
 id uuid primary key default gen_random_uuid(),
 project_id uuid not null references public.projects(id),
 actor_id uuid not null references public.profiles(id),
 quote_id uuid not null references public.quote_requests(id),
 bill_ids uuid[] not null,
 reason text not null,
 created_at timestamptz not null default now()
);
alter table public.job_review_quote_matches enable row level security;
revoke all on public.job_review_quote_matches from public, anon, authenticated;
grant select, insert on public.job_review_quote_matches to service_role;

-- Only sets the quote link. Amounts, payments and budget lines are untouched.
create function public.job_review_match_quote(p_actor uuid, p_project uuid, p_quote uuid, p_bills uuid[], p_reason text)
returns uuid language plpgsql set search_path to '' as $$
declare v_quote public.quote_requests; v_count int; v_id uuid;
begin
 perform public.job_review_require_actor(p_actor);
 if not exists (select 1 from public.profiles a where a.id=p_actor and (a.role::text in ('owner','precon_manager','office_admin')
  or exists (select 1 from public.projects j where j.id=p_project and j.assigned_pm=p_actor))) then
  raise exception 'That job is not assigned to you.' using errcode='42501';
 end if;
 if length(trim(coalesce(p_reason,'')))<8 then raise exception 'Say how you know these bills are for this quote.'; end if;
 select * into v_quote from public.quote_requests where id=p_quote and project_id=p_project and status='accepted' for update;
 if not found then raise exception 'That is not an accepted quote on this job.'; end if;
 if v_quote.subcontractor_id is null then raise exception 'The quote has no sub on it. Set the sub first.'; end if;
 if coalesce(cardinality(p_bills),0)=0 or cardinality(p_bills)<>(select count(distinct b) from unnest(p_bills) b) then raise exception 'List each bill once.'; end if;
 perform 1 from public.invoices where id=any(p_bills) for update;
 select count(*) into v_count from public.invoices i where i.id=any(p_bills) and i.project_id=p_project
  and i.duplicate_of_id is null and i.subcontractor_id=v_quote.subcontractor_id and i.quote_request_id is null;
 if v_count<>cardinality(p_bills) then raise exception 'Every bill must be this sub''s own bill on this job, and not matched yet.'; end if;
 update public.invoices set quote_request_id=p_quote where id=any(p_bills);
 insert into public.job_review_quote_matches(project_id,actor_id,quote_id,bill_ids,reason)
 values(p_project,p_actor,p_quote,p_bills,trim(p_reason)) returning id into v_id;
 return v_id;
end $$;
revoke all on function public.job_review_match_quote(uuid,uuid,uuid,uuid[],text) from public, anon, authenticated;
grant execute on function public.job_review_match_quote(uuid,uuid,uuid,uuid[],text) to service_role;

-- One close per review still holds; the later overhead entry shares its review.
drop index public.project_finance_records_run;
create unique index project_finance_records_run on public.project_finance_records(project_id,kind,review_id)
 where review_id is not null and not (payload ? 'overhead_added_at');

-- Appends the finished version of a close that was waiting on overhead. The
-- original record stays. Nothing but the overhead and the totals may differ.
create function public.complete_project_finance_overhead(p_actor uuid, p_project uuid, p_expected_head uuid, p_payload jsonb)
returns uuid language plpgsql set search_path to '' as $$
declare v_actor text; v_head public.project_finance_records; v_id uuid;
 v_keys constant text[] := array['overhead_pending','allocated_overhead','overhead_allocation','final_cost','profit','margin','overhead_added_at'];
begin
 perform public.job_review_require_actor(p_actor);
 select full_name into v_actor from public.profiles where id=p_actor and (role::text in ('owner','precon_manager')
  or (role::text='project_manager' and lower(btrim(email)) in ('manderson@penneyconstructioninc.com')
   and exists (select 1 from public.projects j where j.id=p_project and j.assigned_pm=p_actor)));
 if not found then raise exception 'Owner or preconstruction manager approval required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_project::text,0));
 select * into v_head from public.project_finance_records where project_id=p_project and kind<>'forecast' order by created_at desc,id desc limit 1;
 if v_head.id is distinct from p_expected_head then raise exception 'Audit history changed. Reload before saving.'; end if;
 if v_head.kind is distinct from 'final' or jsonb_typeof(v_head.payload->'overhead_pending') is distinct from 'array' then raise exception 'This job is not waiting on overhead.'; end if;
 if (p_payload - v_keys) is distinct from (v_head.payload - v_keys) then raise exception 'Only the overhead may be added to a closed job.'; end if;
 if p_payload ? 'overhead_pending' or not (p_payload ? 'overhead_added_at') or jsonb_typeof(p_payload->'allocated_overhead') is distinct from 'number'
  or (p_payload->>'final_cost')::numeric is distinct from (p_payload->>'cost')::numeric+(p_payload->>'payroll_burden')::numeric+(p_payload->>'allocated_overhead')::numeric
  or (p_payload->>'profit')::numeric is distinct from (p_payload->>'contract')::numeric-(p_payload->>'final_cost')::numeric then
  raise exception 'The totals with overhead do not add up.';
 end if;
 insert into public.project_finance_records(project_id,actor_id,actor_name,kind,closed_on,review_id,previous_id,payload)
 values(p_project,p_actor,coalesce(v_actor,'Office reviewer'),'final',v_head.closed_on,v_head.review_id,v_head.id,p_payload) returning id into v_id;
 return v_id;
end $$;
revoke all on function public.complete_project_finance_overhead(uuid,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.complete_project_finance_overhead(uuid,uuid,uuid,jsonb) to service_role;
