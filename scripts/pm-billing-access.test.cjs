const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict'), ts = require('typescript');
function load(path, mocks = {}) {
  const exportsObj = {};
  const code = ts.transpileModule(fs.readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports: exportsObj, require: (id) => mocks[id] ?? {}, console });
  return exportsObj;
}
const access = load('src/lib/auth/role-access.ts', {
  '@/lib/marketing/access': { canManageMarketing: () => true }, '@/lib/inquiries/model': { canManageWebsiteInquiries: () => false },
  '@/lib/materials/access': load('src/lib/materials/access.ts') });
const pm = (name) => ({ role: 'project_manager', email: `${name}@penneyconstructioninc.com` });
const milton = pm('manderson'), howie = pm('hclick'), rick = pm('rdonnelly');
const bill = '/spent/6ec87fbb-246b-4a50-a8b7-f10346939a32';
for (const v of [milton, howie]) {
  assert.equal(access.canManageClientBilling(v), true);
  assert.equal(access.canAccessPath(v, bill), true);
  for (const p of ['/spent', '/spent/review', `${bill}/x`, '/payments', '/payments/review', '/finances', '/money', '/overhead', '/week', '/invoices', '/ceo', '/estimates', '/settings', '/employees', '/bids'])
    assert.equal(access.canAccessPath(v, p), false, p);
  for (const p of ['/projects/a/estimates/b', '/projects/a/bids']) assert.equal(access.canAccessPath(v, p), true, p);
}
assert.equal(access.canManageClientBilling(rick), false);
// The new ordering pages are with the testers only; the older order pages stay open.
for (const p of ['/warehouse/run', '/warehouse/order']) { assert.equal(access.canAccessPath(rick, p), true, p); assert.equal(access.canAccessPath(milton, p), false, p); }
for (const p of ['/warehouse', '/warehouse/orders/1']) assert.equal(access.canAccessPath(milton, p), true, p);
assert.equal(access.canAccessPath(rick, bill), false);
for (const p of ['/projects/a/estimates', '/projects/a/bids']) assert.equal(access.canAccessPath(rick, p), false, p);
for (const v of [null, undefined, {}, { role: 'field', email: milton.email }, { role: 'project_manager' }]) assert.equal(access.canManageClientBilling(v), false);
for (const role of ['owner', 'office_admin', 'precon_manager']) {
  const v = { role, email: 'x@example.test' };
  assert.equal(access.canManageClientBilling(v), true);
  for (const p of [bill, '/spent', '/payments']) assert.equal(access.canAccessPath(v, p), true);
}
const { invoiceCcLine } = load('src/lib/finance/invoice-cc.ts');
assert.equal(invoiceCcLine('a@x.com, b@x.com', []), 'a@x.com, b@x.com');
assert.equal(invoiceCcLine('a@x.com, b@x.com', ['d@x.com', null, 'A@x.com', 'main@x.com'], 'Main@x.com'), 'a@x.com, b@x.com, d@x.com');

// Adding a client: reuses a matching customer, never the main client, refuses Rick.
(async () => {
  let s;
  const client = { auth: { getUser: async () => ({ data: { user: { id: 'u' } } }) }, from(table) {
    const q = { select: () => q, eq: () => q, ilike: () => q, order: () => q,
      insert(row) { s.inserts.push([table, row]); return q; },
      limit: async () => ({ data: s.matches }),
      single: async () => ({ data: table === 'profiles' ? s.who : table === 'projects' ? { customer_id: 'main' } : { id: 'new' } }),
      then: (r) => r({ error: s.linkError ?? null }) };
    return q; } };
  const actions = load('src/lib/actions/customers.ts', { zod: require('zod'), 'next/cache': { revalidatePath() {} }, '@/lib/supabase/server': { createClient: async () => client }, '@/lib/auth/role-access': access });
  const input = { projectId: '6ec87fbb-246b-4a50-a8b7-f10346939a32', first_name: 'Test', last_name: '', email: 'T@x.com', cc_invoices: true };
  const run = (patch, i = input) => { s = { who: milton, matches: [], inserts: [], ...patch }; return actions.addProjectClient(i); };
  assert.equal((await run({})).error, null);
  assert.deepEqual(s.inserts.map((x) => x[0]), ['customers', 'project_customers']);
  assert.equal(s.inserts[0][1].email, 't@x.com');
  assert.equal(s.inserts[1][1].is_primary, false); assert.equal(s.inserts[1][1].cc_invoices, true);
  const reused = await run({ matches: [{ id: 'old', first_name: 'Old', last_name: 'One' }] });
  assert.equal(reused.linkedExisting, 'Old One'); assert.deepEqual(s.inserts.map((x) => x[1].customer_id), ['old']);
  for (const [patch, i] of [[{ matches: [{ id: 'main' }] }], [{ who: rick }], [{}, { ...input, email: 'nope' }], [{}, { ...input, first_name: ' ' }]]) {
    assert.ok((await run(patch, i)).error); assert.equal(s.inserts.length, 0);
  }
  assert.match((await run({ linkError: { code: '23505' } })).error, /already on this job/);
  console.log('PASS: Milton and Howie billing access, Rick and field still refused, office unchanged, CC line, add client.');
})().catch((e) => { console.error(e); process.exit(1); });
