import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
const source = fs.readFileSync(new URL("../src/lib/finance/approved-budget.ts", import.meta.url), "utf8");
const { approvedBudgetCost } = await import(
  `data:text/javascript;base64,${Buffer.from(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText).toString("base64")}`
);
const base = { budgeted_cost: 1000, change_order_id: null };

test("an approved change order with its own estimate line counts once", () => {
  assert.equal(approvedBudgetCost([base, { budgeted_cost: 200, change_order_id: "a" }], [{ status: "approved", cost_impact: 200 }]), 1200);
});
test("draft, void and rejected change orders stay out of the budget", () => {
  for (const status of ["draft", "submitted", "void", "rejected"])
    assert.equal(approvedBudgetCost([base, { budgeted_cost: 200, change_order_id: "a" }], [{ status, cost_impact: 200 }]), 1000);
});
test("an approved change order with no estimate line, or a stale one, uses its approved cost", () => {
  assert.equal(approvedBudgetCost([base], [{ status: "approved", cost_impact: 200 }]), 1200);
  assert.equal(approvedBudgetCost([base, { budgeted_cost: 0, change_order_id: "a" }], [{ status: "approved", cost_impact: "200.10" }]), 1200.1);
});
test("credits lower the budget and section headers are ignored", () => {
  assert.equal(approvedBudgetCost([base, { budgeted_cost: 999, is_section_header: true }], [{ status: "approved", cost_impact: -50 }]), 950);
});
