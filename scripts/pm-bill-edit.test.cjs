const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict'), ts = require('typescript');
function load(path, mocks = {}) {
  const exportsObj = {};
  const code = ts.transpileModule(fs.readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports: exportsObj, require: (id) => mocks[id] ?? {}, console });
  return exportsObj;
}
const access = load('src/lib/auth/role-access.ts', { '@/lib/marketing/access': {}, '@/lib/inquiries/model': {} });
const id = '6ec87fbb-246b-4a50-a8b7-f10346939a32';
const base = { id, project_id: 'p', vendor_name: 'Acme', invoice_number: '12', invoice_date: '2026-12-01', due_date: null, terms: null, trade: null, amount: 100, description: null, notes: null,
  paid_amount: 0, payment_status: 'unpaid', pay_approval_status: null, approved_for_pay_at: null, source: 'app', split_group_id: null, quickbooks_id: null, quickbooks_bill_id: null, quickbooks_purchase_id: null, updated_at: 'T1' };
const form = { vendor_name: 'Acme', invoice_number: '12', invoice_date: '2026-12-01', due_date: '', terms: '', trade: '', amount: 100, description: '', notes: '' };
const person = (name, role = 'project_manager') => ({ id: 'u', email: `${name}@penneyconstructioninc.com`, full_name: name, role });
let s;
const db = { from(table) {
  let patch = null; const eqs = {};
  const q = { select: () => q, ilike: () => q, is: () => q, neq: () => q, eq(k, v) { eqs[k] = v; return q; },
    update(v) { patch = v; return q; },
    insert: async (row) => { s.history.push([table, row]); return { error: null }; },
    limit: async () => ({ data: table === 'bank_transaction_matches' ? s.matches : s.others, error: null }),
    maybeSingle: async () => {
      if (!patch) return { data: s.bill };
      if (s.dbError) return { data: null, error: { message: s.dbError } };
      if (eqs.updated_at !== s.bill.updated_at || s.raced) return { data: null, error: null };
      s.saved = patch; return { data: { ...s.bill, ...patch }, error: null };
    } };
  return q; } };
const { updateBill } = load('src/lib/actions/vendor-bills.ts', { zod: require('zod'), 'next/cache': { revalidatePath() {} }, '@/lib/supabase/server': { createClient: async () => db }, '@/lib/supabase/admin': { createAdminClient: () => db },
  '@/lib/auth/get-user': { getUser: async () => s.user }, '@/lib/auth/role-access': access, '@/lib/bills/duplicate': load('src/lib/bills/duplicate.ts'),
  '@/lib/subs/resolve-subcontractor': { resolveSubcontractorId: async () => 'sub' }, '@/lib/finance/spend-category': { resolveVendorType: () => 'supplier' } });
const run = (edit, bill = {}, patch = {}) => { s = { user: { realProfile: person('manderson') }, bill: { ...base, ...bill }, matches: [], others: [], history: [], saved: null, ...patch }; return updateBill(id, 'T1', { ...form, ...edit }); };
const refused = async (why, ...args) => { assert.match((await run(...args)).error ?? '', why); assert.equal(s.saved, null); assert.equal(s.history.length, 0); };
(async () => {
  // Only what changed is written, with the old values kept.
  assert.equal((await run({ amount: 125.5 })).error, undefined);
  assert.equal(s.saved.amount, 125.5); assert.ok(!('vendor_name' in s.saved)); assert.ok(!('paid_amount' in s.saved));
  assert.equal(s.history[0][1].details.before.amount, 100); assert.equal(s.history[0][1].user_id, 'u');
  await run({}); assert.equal(s.saved, null);
  await run({ vendor_name: 'New Co' }); assert.equal(s.saved.subcontractor_id, 'sub'); assert.equal(s.saved.vendor_type, 'supplier');
  // Paid bills keep paid = amount. Approval is asked for again when the money changes, not for a note.
  await run({ amount: 90 }, { payment_status: 'paid', paid_amount: 100, approved_for_pay_at: 'x' });
  assert.equal(s.saved.paid_amount, 90); assert.ok(!('approved_for_pay_at' in s.saved));
  assert.match((await run({ amount: 90 }, { pay_approval_status: 'approved' })).notice, /Approve it for pay again/); assert.equal(s.saved.pay_approval_status, 'pending');
  await run({ notes: 'hi' }, { pay_approval_status: 'approved' }); assert.ok(!('pay_approval_status' in s.saved));
  // QuickBooks copy: saves and says so.
  assert.match((await run({ amount: 90, notes: 'mine' }, { quickbooks_bill_id: '7' })).notice, /QuickBooks still has/);
  assert.match(s.saved.notes, /^mine\nQuickBooks still has the old version: Acme #12 2026-12-01 \$100\.00/);
  // Refusals write nothing.
  await refused(/came in from QuickBooks/, { amount: 90 }, { source: 'quickbooks' });
  await refused(/bank already shows/, { amount: 90 }, {}, { matches: [{ id: 'm' }] });
  await refused(/already entered/, { invoice_number: 'INV-0013' }, {}, { others: [{ id: 'o', invoice_number: '13', split_group_id: null }] });
  await refused(/Someone changed/, { amount: 90 }, { updated_at: 'T2' });
  await refused(/Someone changed/, { amount: 90 }, {}, { raced: true });
  await refused(/is closed/, { amount: 90 }, {}, { dbError: 'Nov 2026 is closed.' });
  await refused(/Enter a vendor/, { vendor_name: ' ' });
  for (const amount of [0, 1.234, NaN]) await refused(/Enter a vendor/, { amount });
  await refused(/Enter a vendor/, { invoice_date: '2026-02-30' });
  for (const who of [person('rdonnelly'), person('manderson', 'field'), null]) await refused(/don't have access/, { amount: 90 }, {}, { user: { realProfile: who } });
  await run({ amount: 90 }, {}, { user: { realProfile: person('hclick') } }); assert.equal(s.saved.amount, 90);
  await run({ amount: 90 }, {}, { user: { realProfile: person('nsmith', 'owner') } }); assert.equal(s.saved.amount, 90);
  console.log('PASS: bill edits.');
})().catch((e) => { console.error(e); process.exit(1); });
