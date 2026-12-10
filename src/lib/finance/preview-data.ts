import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { financialRows } from "@/lib/crew/load-labor-ledger";
import { buildCashStatement, toCents } from "./cash-statement";

/**
 * Bank year for the Finances design preview (/finances/preview).
 *
 * Read-only. Uses the same bank import, receipts and paid bills as the Cash
 * flow tab and the same buildCashStatement() rules, then adds two views the
 * current page does not show: how each month's recorded receipts compare with
 * the bank's deposits, and how many imported lines have no linked record yet.
 */

const RECONCILED = new Set(["matched", "partial", "no_invoice_expected", "reconciled"]);

const SOURCES = [
  { key: "eastern_deposit", label: "Deposits" },
  { key: "eastern_check", label: "Checks" },
  { key: "eastern_ach", label: "ACH and transfers" },
  { key: "capone", label: "Capital One card" },
] as const;

export const getBankYear = cache(async () => {
  const db = await createClient();
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const start = `${today.slice(0, 4)}-01-01`;

  const [bank, receipts] = await Promise.all([
    financialRows((from, to) => db.from("bank_transactions")
      .select("id, source, txn_date, amount, direction, description, category_key, match_status")
      .gte("txn_date", start).lte("txn_date", today)
      .order("id").range(from, to)),
    financialRows((from, to) => db.from("payments_received")
      .select("id, received_date, amount").gte("received_date", start).lte("received_date", today)
      .order("id").range(from, to)),
  ]);
  const through = bank
    .filter((r) => String(r.source).startsWith("eastern"))
    .reduce<string | null>((max, r) => (max === null || r.txn_date > max ? r.txn_date : max), null);
  const billsFrom = through ?? start;
  const bills = await financialRows((from, to) => db.from("invoices")
    .select("id, vendor_name, invoice_date, paid_date, amount, paid_amount, payment_status, payment_method, duplicate_of_id")
    .is("duplicate_of_id", null).eq("payment_status", "paid")
    .or(`paid_date.gte.${billsFrom},and(paid_date.is.null,invoice_date.gte.${billsFrom})`)
    .order("id").range(from, to));

  const statement = buildCashStatement({ bank, receipts, bills, today });

  const unmatched = SOURCES.map((source) => {
    const rows = bank.filter((r) => r.source === source.key);
    const open = rows.filter((r) => !RECONCILED.has(r.match_status ?? ""));
    return {
      ...source,
      lines: rows.length,
      open: open.length,
      openCents: open.reduce((sum, r) => sum + Math.abs(toCents(r.amount) ?? 0), 0),
    };
  });

  const tieOut = statement.months
    .filter((m) => !m.provisional && m.bankCount > 0)
    // Bank side is deposits less returned (bounced) checks: a bounced check is
    // a negative receipt in the app, so it has to come off the bank side too.
    .map((m) => ({ key: m.key, bank: m.cashIn, app: m.recordedReceipts, diff: m.recordedReceipts - m.cashIn }));

  return { today, statement, unmatched, tieOut };
});

/** Months that have been locked in accounting_periods. Empty when none are. */
export const getLockedMonths = cache(async () => {
  const db = await createClient();
  const { data, error } = await db.from("accounting_periods").select("month, status, locked_at");
  if (error) throw new Error("Month locks could not load.");
  return (data ?? []).filter((p) => p.locked_at && p.status !== "open").map((p) => String(p.month).slice(0, 7));
});
