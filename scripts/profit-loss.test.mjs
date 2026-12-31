import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

const url = (path, swap = {}) => {
  let src = fs.readFileSync(new URL(path, import.meta.url), "utf8");
  for (const [from, to] of Object.entries(swap)) src = src.replaceAll(`"${from}"`, JSON.stringify(to));
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  return `data:text/javascript;base64,${Buffer.from(out).toString("base64")}`;
};
const cash = url("../src/lib/finance/cash-statement.ts"), category = url("../src/lib/finance/spend-category.ts");
const { buildProfitMonths, paydays } = await import(url("../src/lib/finance/profit-loss.ts", {
  "./cash-statement": cash, "./spend-category": category,
  "./month-tracker": url("../src/lib/finance/month-tracker.ts", { "./spend-category": category, "./cash-statement": cash }),
  "./overhead-allocation": url("../src/lib/finance/overhead-allocation.ts"),
}));

const bill = (o = {}) => ({ vendor_name: "Cosentino Plumbing", vendor_type: "subcontractor", trade: "plumbing", invoice_date: "2026-11-03", amount: 1000, paid_amount: 0, payment_status: "unpaid", payment_method: "check", project_id: "job", is_overhead: false, is_capex: false, ...o });
const nov = { month: "2026-11-01", office_burdened: 400, field_burdened: 800, fees: 40 };
const run = (o) => buildProfitMonths({ months: ["2026-11"], today: "2026-12-31", bills: [], receipts: [], splits: [nov], ...o });

test("profit is money in, less job costs, less overhead, to the penny", () => {
  const [m] = run({
    receipts: [{ received_date: "2026-11-05", amount: "5000.10" }, { received_date: "2026-12-01", amount: 999 }],
    bills: [bill(), bill({ is_overhead: true, line_text: "Rent", amount: 300.05 })],
  });
  assert.equal(m.jobCosts, 180000);
  assert.equal(m.gross, 320010);
  assert.equal(m.overhead, 74005);
  assert.equal(m.net, 246005);
  assert.equal(m.payroll, "reported");
});

test("payroll rows, card payoffs, duplicates and internal rows never count twice", () => {
  const [m] = run({ bills: [
    bill({ vendor_name: "ADP Payroll", is_overhead: true }), bill({ vendor_name: "In-House Labor" }),
    bill({ vendor_name: "Capital One Crd Cd", project_id: null, is_overhead: null }),
    bill({ duplicate_of_id: "x" }), bill({ payment_method: "internal" }),
  ] });
  assert.equal(m.jobCosts, 80000);
  assert.equal(m.overhead, 44000);
});

test("a van is beside the profit; a vendor credit lowers cost", () => {
  const [m] = run({ bills: [bill({ is_overhead: true, is_capex: true, amount: 45000 }), bill({ amount: -200 })] });
  assert.equal(m.bigPurchases, 4500000);
  assert.equal(m.jobCosts, 60000);
});

test("a month with no ADP report is estimated by paydays and says so", () => {
  assert.equal(paydays("2026-11", "2026-11-31"), 4);
  assert.equal(paydays("2026-12", "2026-12-31"), 5);
  const [m] = run({ months: ["2026-12"] });
  assert.equal(m.payroll, "estimated");
  assert.equal(m.payrollFrom, "2026-11");
  assert.equal(m.jobCosts, 100000);
  assert.equal(m.overhead, 55000);
  assert.equal(run({ months: ["2026-12"], splits: [] })[0].payroll, "missing");
});
