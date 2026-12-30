-- Milton may close (never reopen or forecast) a job assigned to him (Jorge,
-- 12/30). Only the approver check changes; every audit check below it stays.
-- Edits the live definition in place so no other line can drift.
do $$
declare v_def text; v_new text;
 v_old constant text := 'where id=p_actor and role::text in (''owner'',''precon_manager'');';
begin
 v_def := pg_get_functiondef('public.append_project_finance_record(uuid,uuid,text,uuid,uuid,date,jsonb,jsonb)'::regprocedure);
 if (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old) <> 1 then
  raise exception 'append_project_finance_record changed; review this migration';
 end if;
 v_new := replace(v_def, v_old, 'where id=p_actor and (role::text in (''owner'',''precon_manager'')
  or (p_kind=''final'' and role::text=''project_manager'' and lower(btrim(email)) in (''manderson@penneyconstructioninc.com'')
   and exists (select 1 from public.projects j where j.id=p_project and j.assigned_pm=p_actor)));');
 execute v_new;
end $$;
