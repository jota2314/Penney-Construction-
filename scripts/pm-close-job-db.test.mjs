// PGLITE_MODULE = path to @electric-sql/pglite. In-memory only, never Penney records.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
const { PGlite } = await import(process.env.PGLITE_MODULE ? pathToFileURL(process.env.PGLITE_MODULE).href : "@electric-sql/pglite");
const sql = name => fs.readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
const id = n => `00000000-0000-4000-8000-0000000000${n}`;

test("only the named PM, only on his assigned job, only a final close", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
 create function auth.uid() returns uuid language sql as $$select null::uuid$$;
 create table public.profiles(id uuid primary key,role text,full_name text,email text);
 create table public.projects(id uuid primary key,assigned_pm uuid);
 create table public.project_files(id uuid primary key,project_id uuid);
 create table public.job_review_runs(id uuid primary key,project_id uuid,actor_id uuid,checked_at timestamptz,snapshot jsonb,result jsonb);
 create table public.job_review_evidence(id uuid primary key,project_id uuid);
 create function public.job_review_require_actor(p_actor_id uuid) returns void language plpgsql as $$begin end$$;
 create function public.job_review_snapshot(p_actor_id uuid,p_project_id uuid) returns jsonb language sql as $$select '{"records":{}}'::jsonb$$;
 grant usage on schema public to service_role;`);
    await db.exec(sql("20261009235543_unified_finance_audit_history.sql"));
    await db.exec(sql("20261230203000_pm_closes_own_job.sql"));
    await db.exec(`insert into public.profiles values('${id("01")}','project_manager','Milton','MAnderson@penneyconstructioninc.com'),('${id("02")}','project_manager','Howie','hclick@penneyconstructioninc.com'),('${id("03")}','owner','Ryan','r@x');
 insert into public.projects values('${id("11")}','${id("01")}'),('${id("12")}','${id("02")}');
 insert into public.project_files values('${id("21")}','${id("11")}'),('${id("22")}','${id("12")}');
 insert into public.job_review_runs select gen_random_uuid(),p.id,a.id,now(),'{"records":{}}','{"money":{"recorded_cost":1,"contract":2}}' from public.projects p cross join public.profiles a;
 grant all on all tables in schema public to service_role; set role service_role;`);
    const add = async (actor, job, kind, head = null) => {
      const run = (await db.query("select id from public.job_review_runs where actor_id=$1 and project_id=$2", [actor, job])).rows[0].id;
      const body = { cost: 1, contract: 2, note: "Verified completed test audit", report_file_id: job === id("11") ? id("21") : id("22"), attestation: "ok" };
      return (await db.query("select public.append_project_finance_record($1,$2,$3,$4,$5,$6,$7,$8) id", [actor, job, kind, kind === "reopen" ? null : run, head, kind === "final" ? "2026-01-01" : null, body, []])).rows[0].id;
    };
    const refused = /approval required/;
    await assert.rejects(() => add(id("01"), id("12"), "final"), refused);
    await assert.rejects(() => add(id("02"), id("12"), "final"), refused);
    await assert.rejects(() => add(id("01"), id("11"), "forecast"), refused);
    const closed = await add(id("01"), id("11"), "final");
    await assert.rejects(() => add(id("01"), id("11"), "reopen", closed), refused);
    assert.ok(await add(id("03"), id("11"), "reopen", closed));
  } finally { await db.close(); }
});
