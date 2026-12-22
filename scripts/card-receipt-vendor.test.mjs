// Building Center is always a paid card receipt, never a bill to pay.
// Run: node --test scripts/card-receipt-vendor.test.mjs
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

const compile = (path) => ts.transpileModule(readFileSync(path, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
function load(path, stubs = {}) {
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', compile(path))((id) => stubs[id] ?? {}, mod, mod.exports);
  return mod.exports;
}
const category = load('src/lib/finance/spend-category.ts');

test('every Building Center spelling in the books is a card receipt', () => {
  for (const v of ['Building Center of Essex', 'Building Center of Gloucester', 'BUILDING CENTER GLOUCEST', 'The Building Center, Inc.'])
    assert.equal(category.isCardReceiptVendor(v), true, v);
});

test('other vendors still file as bills', () => {
  for (const v of ['Lansing Building Products', 'Boston Building Pro', 'Evolution Building Inc.', 'Hastings Floor Covering, Inc.', 'DL Services HVAC', 'Jackson Lumber', '', null, undefined])
    assert.equal(category.isCardReceiptVendor(v), false, String(v));
});

/** Runs the real commit route with the database, email and QuickBooks stubbed. */
async function fileBill(vendor, extra = {}) {
  const log = { inserted: null, expense: 0, bill: 0, payNotice: 0, captured: 0, docKind: null };
  const from = (table) => {
    const q = {};
    for (const m of ['select', 'eq', 'in', 'ilike', 'gte', 'limit', 'order', 'update', 'is']) q[m] = () => q;
    q.insert = (row) => { log.inserted = row; return q; };
    const data = { projects: { id: 'p1', name: 'Pedersen', project_number: 'PC-1' }, invoices: { id: 'i1' }, profiles: { id: 'u1', full_name: 'Ryan' } }[table];
    q.single = q.maybeSingle = async () => ({ data, error: null });
    q.then = (ok) => ok({ data: table === 'estimate_line_items' ? [{ id: 'l1', estimates: { project_id: 'p1' } }] : [], error: null });
    return q;
  };
  const db = { from, rpc: async () => ({ data: [], error: null }), storage: { from: () => ({ download: async () => ({ data: null }) }) } };
  const route = load('src/app/api/bills/commit/route.ts', {
    'next/server': { NextResponse: { json: (body, init) => ({ body, status: init?.status ?? 200 }) } },
    '@/lib/finance/spend-category': category,
    '@/lib/supabase/server': { createClient: async () => db },
    '@/lib/supabase/admin': { createAdminClient: () => db },
    '@/lib/bills/caller': { resolveBillCaller: async () => ({ ok: true, caller: { profileId: 'u1', email: 'x', db } }) },
    '@/lib/auth/role-access': { canApproveBillPay: () => true },
    '@/lib/subs/resolve-subcontractor': { resolveSubcontractorId: async () => null },
    '@/lib/bills/duplicate': { findBookedDuplicate: async () => null },
    '@/lib/finance/quote-detection': { detectQuoteDocument: () => ({ isQuote: false }) },
    '@/lib/finance/credit-detection': { detectCreditDocument: () => ({ isCredit: false }) },
    '@/lib/quickbooks/expenses': {
      pushVendorExpenseToQuickBooks: async () => { log.expense++; },
      pushVendorBillToQuickBooks: async () => { log.bill++; },
    },
    '@/lib/notifications/tagged-mentions': {
      notifyBillApprovedForPay: async () => { log.payNotice++; },
      notifyFieldInvoiceCaptured: async (n) => { log.captured++; log.docKind = n.docKind; },
    },
  });
  const res = await route.POST({ json: async () => ({
    vendor, amount: 391.51, projectId: 'p1', date: '2026-12-21', invoiceNumber: '1994285',
    paid: false, paymentMethod: 'credit_card', approveForPay: true, documentType: 'invoice',
    allocations: [{ lineItemId: 'l1', amount: 391.51 }], ...extra,
  }) });
  return { res, log };
}

test('Building Center filed as unpaid + approved: no pay notice, card charge to QuickBooks', async () => {
  const { res, log } = await fileBill('Building Center of Essex');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(log.inserted.payment_status, 'paid');
  assert.equal(log.inserted.payment_method, 'credit_card');
  assert.equal(log.inserted.pay_approval_status, null);
  assert.deepEqual([log.payNotice, log.expense, log.bill, log.docKind], [0, 1, 0, 'receipt']);
});

test('a PAID-stamped Building Center invoice is still the card, not a check', async () => {
  const { log } = await fileBill('Building Center of Essex', { paid: true, paymentMethod: 'check' });
  assert.equal(log.inserted.payment_method, 'credit_card');
});

test('any other vendor still files unpaid and Nicole still gets the pay notice', async () => {
  const { res, log } = await fileBill('Hastings Floor Covering, Inc.');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(log.inserted.payment_status, 'unpaid');
  assert.equal(log.inserted.pay_approval_status, 'approved');
  assert.deepEqual([log.payNotice, log.expense, log.bill], [1, 0, 1]);
});
