// Run with PGLITE_MODULE=/absolute/path/to/@electric-sql/pglite/dist/index.js.
// All mutations occur in an isolated in-memory PostgreSQL database.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const { PGlite } = await import(process.env.PGLITE_MODULE
  ? pathToFileURL(process.env.PGLITE_MODULE).href : '@electric-sql/pglite');
const db = new PGlite();
const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
await db.exec(read('./client-invoice-credit-test-schema.sql'));
await db.exec(read('../supabase/migrations/20261001005249_mcp_client_finance.sql'));
await db.exec(read('../supabase/migrations/20261021203124_apply_approved_client_invoice_credit.sql'));
await db.exec(read('../supabase/migrations/20261103150000_revise_sent_client_invoice_in_place.sql'));
await db.exec(`alter table profiles add column email text;
  create table project_customers(id uuid primary key default gen_random_uuid(), project_id uuid, customer_id uuid);
  insert into project_customers(project_id) values(gen_random_uuid());`);
const applyDef = async () => (await db.query(`select pg_get_functiondef('finance_internal.apply_receipt(uuid,uuid,uuid,uuid)'::regprocedure) d`)).rows[0].d;
const before = await applyDef();
await db.exec(read('../supabase/migrations/20261223150000_pm_client_billing_access.sql'));
after(() => db.close());

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const people = {
  owner: [id(1), 'owner', 'rpenney@penneyconstructioninc.com'],
  luis: [id(2), 'office_admin', 'luis@example.test'],
  milton: [id(3), 'project_manager', 'MAnderson@penneyconstructioninc.com'],
  howie: [id(4), 'project_manager', 'hclick@penneyconstructioninc.com'],
  rick: [id(5), 'project_manager', 'rdonnelly@penneyconstructioninc.com'],
  field: [id(6), 'field', 'field@example.test'],
  demoted: [id(7), 'field', 'manderson@penneyconstructioninc.com'],
  noEmail: [id(8), 'project_manager', null],
};
for (const p of Object.values(people)) await db.query('insert into profiles(id,role,email) values($1,$2,$3)', p);
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];

async function billing(who) {
  await db.exec(`set test.role='authenticated'; set test.uid='${people[who][0]}'`);
  const project = (await one(`insert into projects(name) values('T') returning id`)).id;
  const mk = async (n) => one(`insert into client_invoices(project_id,invoice_number,title,amount,line_items,terms,status,sent_to_client_at)
    values($1,$2,'P',1000,'[{"description":"Work","amount":1000}]','Due','sent',now()) returning id,updated_at::text stamp`, [project, n]);
  const [a, b, c] = [await mk(1), await mk(2), await mk(3)];
  const co = await one(`insert into change_orders(project_id,change_order_number,title,status,price_impact) values($1,1,'Credit','approved',-100) returning id,updated_at::text stamp`, [project]);
  const pay = (await one(`insert into payments_received(project_id,amount,review_status,received_date) values($1,1000,'ok','2026-12-01') returning id`, [project])).id;
  return {
    revise: () => db.query('select revise_client_invoice($1,$2,$3,$4,$5,$6,$7)', [a.id, project, a.stamp, 'New', 'Due', JSON.stringify([{ description: 'Work', amount: 900 }]), 'fix']),
    credit: () => db.query('select apply_client_invoice_credit($1,$2,$3,$4,$5,$6)', [b.id, project, b.stamp, co.id, co.stamp, 'credit']),
    receipt: () => db.query('select apply_client_invoice_receipt($1,$2,$3)', [c.id, project, pay]),
    amounts: async () => (await db.query('select amount::float a, status from client_invoices where project_id=$1 order by invoice_number', [project])).rows,
  };
}
for (const who of ['owner', 'luis', 'milton', 'howie']) test(`${who} can revise, credit and apply a payment`, async () => {
  const b = await billing(who);
  await b.revise(); await b.credit(); await b.receipt();
  assert.deepEqual(await b.amounts(), [{ a: 900, status: 'sent' }, { a: 900, status: 'sent' }, { a: 1000, status: 'paid' }]);
});
for (const who of ['rick', 'field', 'demoted', 'noEmail']) test(`${who} is still refused and nothing changes`, async () => {
  const b = await billing(who);
  for (const action of ['revise', 'credit', 'receipt']) await assert.rejects(b[action](), /do not have access/);
  assert.deepEqual(await b.amounts(), [1, 2, 3].map(() => ({ a: 1000, status: 'sent' })));
});
test('only the access check in apply_receipt changed', async () => {
  const strip = s => s.replace(/if (p_actor_id is null or not exists[\s\S]*?|not finance_internal\.can_manage_client_billing\(p_actor_id\)) then/, 'GATE').replace(/\r/g, '');
  assert.equal(strip(await applyDef()), strip(before));
});
test('existing extra contacts are not copied on invoices', async () => {
  assert.equal((await one('select cc_invoices v from project_customers')).v, false);
});
