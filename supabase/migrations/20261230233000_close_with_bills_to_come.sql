-- A job may close with an accepted quote not billed yet, carried at the quoted
-- price (Jorge, 12/30). When overhead is added later, that amount stays in the
-- final cost. Edits the live definition in place so no other line can drift.
do $$
declare v_def text;
 v_old constant text := '(p_payload->>''payroll_burden'')::numeric+(p_payload->>''allocated_overhead'')::numeric';
begin
 v_def := pg_get_functiondef('public.complete_project_finance_overhead(uuid,uuid,uuid,jsonb)'::regprocedure);
 if (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old) <> 1 then
  raise exception 'complete_project_finance_overhead changed; review this migration';
 end if;
 execute replace(v_def, v_old, '(p_payload->>''payroll_burden'')::numeric+coalesce((p_payload->>''bills_to_come'')::numeric,0)+(p_payload->>''allocated_overhead'')::numeric');
end $$;
