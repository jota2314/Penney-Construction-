// PGLITE_MODULE = path to @electric-sql/pglite. In-memory only, never Penney records.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
const { PGlite } = await import(process.env.PGLITE_MODULE ? pathToFileURL(process.env.PGLITE_MODULE).href : "@electric-sql/pglite");
const sql = name => fs.readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
const id = n => `00000000-0000-4000-8000-0000000000${n}`;
const MILTON = id("01"), HOWIE = id("02"), RYAN = id("03"), JOB = id("11"), QUOTE = id("31");

test("quote matching and later overhead: own job only, nothing else changes", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
 create function auth.uid() returns uuid language sql as $$select null::uuid$$;
 create table public.profiles(id uuid primary key,role text,full_name text,email text);
 create table public.projects(id uuid primary key,assigned_pm uuid);
 create table public.project_files(id uuid primary key,project_id uuid);
 create table public.quote_requests(id uuid primary key,project_id uuid,status text,subcontractor_id uuid,amount numeric);
 create table public.invoices(id uuid primary key,project_id uuid,subcontractor_id uuid,duplicate_of_id uuid,quote_request_id uuid,amount numeric);
 create table public.job_review_runs(id uuid primary key,project_id uuid,actor_id uuid,checked_at timestamptz,snapshot jsonb,result jsonb);
 create table public.job_review_evidence(id uuid primary key default gen_random_uuid(),project_id uuid,classification text constraint job_review_evidence_classification_check check (classification in ('question')));
 create function public.job_review_require_actor(p_actor_id uuid) returns void language plpgsql as $$begin end$$;
 create function public.job_review_snapshot(p_actor_id uuid,p_project_id uuid) returns jsonb language sql as $$select '{"records":{}}'::jsonb$$;
 grant usage on schema public to service_role;`);
    for (const m of ["20261009235543_unified_finance_audit_history.sql", "20261230203000_pm_closes_own_job.sql", "20261230220000_pm_closeout_tools.sql", "20261230233000_close_with_bills_to_come.sql"]) await db.exec(sql(m));
    await db.exec(`insert into public.profiles values('${MILTON}','project_manager','Milton','manderson@penneyconstructioninc.com'),('${HOWIE}','project_manager','Howie','hclick@penneyconstructioninc.com'),('${RYAN}','owner','Ryan','r@x');
 insert into public.projects values('${JOB}','${MILTON}');insert into public.project_files values('${id("21")}','${JOB}');
 insert into public.quote_requests values('${QUOTE}','${JOB}','accepted','${id("41")}',100);
 insert into public.invoices values('${id("51")}','${JOB}','${id("41")}',null,null,60),('${id("52")}','${JOB}','${id("41")}',null,null,40),('${id("53")}','${JOB}','${id("42")}',null,null,40);
 insert into public.job_review_runs values('${id("61")}','${JOB}','${MILTON}',now(),'{"records":{}}','{"money":{"recorded_cost":60,"contract":100}}');
 grant all on all tables in schema public to service_role; set role service_role;`);
    const match = (actor, bills) => db.query("select public.job_review_match_quote($1,$2,$3,$4,$5) id", [actor, JOB, QUOTE, bills, "Same invoice numbers as the quote"]);
    await assert.rejects(() => match(HOWIE, [id("51")]), /not assigned/);
    await assert.rejects(() => match(MILTON, [id("51"), id("53")]), /this sub's own bill/);
    await assert.rejects(() => match(MILTON, [id("51"), id("51")]), /once/);
    await match(MILTON, [id("51"), id("52")]);
    await assert.rejects(() => match(MILTON, [id("51")]), /not matched yet/);
    assert.deepEqual((await db.query("select amount::int a,quote_request_id q from public.invoices order by id")).rows, [{ a: 60, q: QUOTE }, { a: 40, q: QUOTE }, { a: 40, q: null }]);

    const body = { cost: 60, contract: 100, payroll_burden: 0, bills_to_come: 5, note: "Verified completed test audit", report_file_id: id("21"), attestation: "ok", overhead_pending: ["2026-12"], allocated_overhead: null, final_cost: null, profit: null, margin: null };
    const closed = (await db.query("select public.append_project_finance_record($1,$2,'final',$3,null,'2026-01-01',$4,$5) id", [MILTON, JOB, id("61"), body, []])).rows[0].id;
    const done = { ...body, allocated_overhead: 10, final_cost: 75, profit: 25, margin: 0.25, overhead_added_at: "2027-01-20" }; delete done.overhead_pending;
    const add = (actor, payload, head = closed) => db.query("select public.complete_project_finance_overhead($1,$2,$3,$4) id", [actor, JOB, head, payload]);
    await assert.rejects(() => add(HOWIE, done), /approval required/);
    await assert.rejects(() => add(MILTON, { ...done, cost: 50, final_cost: 65, profit: 35 }), /Only the overhead/);
    await assert.rejects(() => add(MILTON, { ...done, profit: 31 }), /do not add up/);
    await assert.rejects(() => add(MILTON, { ...done, final_cost: 70, profit: 30 }), /do not add up/);
    const final = (await add(MILTON, done)).rows[0].id;
    await assert.rejects(() => add(RYAN, done, final), /not waiting/);
    assert.equal((await db.query("select count(*)::int n from public.project_finance_records")).rows[0].n, 2);
  } finally { await db.close(); }
});
