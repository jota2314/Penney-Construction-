"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/auth/get-user";
import { z } from "zod";
import { canApproveBillPay, canManageClientBilling } from "@/lib/auth/role-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { billNumberKey, vendorFamilyToken } from "@/lib/bills/duplicate";
import { resolveSubcontractorId } from "@/lib/subs/resolve-subcontractor";
import { resolveVendorType } from "@/lib/finance/spend-category";
import { notifyBillApprovedForPay } from "@/lib/notifications/tagged-mentions";
import { pushVendorExpenseToQuickBooks } from "@/lib/quickbooks/expenses";

/**
 * Office-side vendor bill helpers: the pickers behind the "Add a bill" dialog
 * and the mark-paid action that turns an A/P bill into a booked payment (and
 * mirrors it into QuickBooks on the payer's card).
 */

export type PayerOption = { id: string; name: string };

/*
 * The office bill dialog gets its job list from listCaptureJobOptions()
 * (@/lib/actions/field-capture) — the SAME picker the crew capture and the
 * spend organizer use. There used to be a listBillJobOptions() here that
 * filtered `status.in.(contracted,in_progress)` plus overhead, which showed
 * 27 of 121 jobs.
 *
 * That silently broke filing: a sub's FINAL invoice arrives after the job has
 * moved to `audit`, so the job it belongs to was not in the dropdown at all.
 * Picardi Electric's #3358 for Weidlein Bathroom (PC-2026-067, audit) is the
 * case in point — Nicole had no pickable destination and had to file it with
 * no job, where it landed outside every "needs a job" count.
 *
 * A bill can belong to a job in ANY state (a permit on a lead that never
 * signed is still that lead's cost), so never re-narrow this by status. Sort
 * the buckets, don't filter them.
 */

/** Everyone who could have paid a bill (card-holder matching for QB). */
export async function listPayerOptions(): Promise<PayerOption[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("profiles")
    .select("id, full_name")
    .order("full_name", { ascending: true })
    .limit(50);
  const seen = new Set<string>();
  return (data ?? [])
    .filter((p) => p.full_name && !seen.has(p.full_name) && seen.add(p.full_name))
    .map((p) => ({ id: p.id, name: p.full_name as string }));
}

/**
 * Approve an unpaid bill for payment. PMs file the invoice; Jorge, Ryan,
 * Howie, Bill, Milton or Nicole approve; the approval pings Nicole it is good to pay. The approver
 * allowlist is the gate — the button can render for anyone, the action holds.
 */
export async function approveBillForPay(invoiceId: string): Promise<{ error?: string }> {
  const user = await getUser();
  const profile = user?.profile;
  if (!user || !profile) return { error: "Not authenticated" };
  // Impersonation check on the REAL account, so View-as can't approve.
  const realEmail = user.realProfile?.email ?? user.email;
  if (!canApproveBillPay(realEmail)) {
    return { error: "Only Jorge, Ryan, Howie, Bill, Milton or Nicole can approve bills for pay" };
  }

  const supabase = await createClient();
  const { data: bill } = await supabase
    .from("invoices")
    .select("id, vendor_name, amount, payment_status, pay_approval_status, approved_for_pay_at, invoice_number, due_date, project_id, projects(name, project_number)")
    .eq("id", invoiceId)
    .maybeSingle();
  if (!bill) return { error: "Bill not found" };
  if (bill.payment_status === "paid") return { error: "Already paid" };
  if (bill.pay_approval_status === "approved" || bill.approved_for_pay_at) return { error: "Already approved" };

  // Both approval stamps, so the project Invoices tab and this list agree.
  const approvedAt = new Date().toISOString();
  const { error } = await supabase
    .from("invoices")
    .update({
      pay_approval_status: "approved",
      pay_approved_by: profile.id,
      pay_approved_at: approvedAt,
      approved_for_pay_at: approvedAt,
      approved_for_pay_by: profile.id,
    })
    .eq("id", invoiceId);
  if (error) return { error: error.message };

  // Best-effort ping to Nicole — a notify failure never undoes the approval.
  try {
    const proj = (Array.isArray(bill.projects) ? bill.projects[0] : bill.projects) as
      | { name: string; project_number: string | null }
      | null;
    await notifyBillApprovedForPay({
      actorId: profile.id,
      actorName: profile.full_name || "Someone",
      invoiceId,
      vendorName: bill.vendor_name || "Unknown vendor",
      amount: bill.amount === null ? null : Number(bill.amount),
      projectLabel: proj
        ? [proj.project_number, proj.name].filter(Boolean).join(" ")
        : "no job",
      invoiceNumber: bill.invoice_number,
      dueDate: bill.due_date,
      url: `/spent/${invoiceId}`,
    });
  } catch (err) {
    console.error("[approveBillForPay] notify failed", {
      invoiceId,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  revalidatePath("/invoices");
  revalidatePath("/spent");
  revalidatePath("/finances/daily-log");
  revalidatePath(`/spent/${invoiceId}`);
  return {};
}

/**
 * An unpaid bill got paid. Book the payment and mirror it into QuickBooks —
 * the QB push is idempotent and records its own failures, so a QBO hiccup
 * never blocks the payment from being recorded.
 */
export async function markBillPaid(input: {
  invoiceId: string;
  method: "credit_card" | "check" | "cash" | "ach";
  paidById?: string;
  paidDate?: string;
}): Promise<{ error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  const { data: bill } = await supabase
    .from("invoices")
    .select("id, amount, payment_status")
    .eq("id", input.invoiceId)
    .maybeSingle();
  if (!bill) return { error: "Bill not found" };
  if (bill.payment_status === "paid") return { error: "Already marked paid" };

  const paidDate =
    input.paidDate && /^\d{4}-\d{2}-\d{2}$/.test(input.paidDate)
      ? input.paidDate
      : new Date().toISOString().slice(0, 10);

  const { error } = await supabase
    .from("invoices")
    .update({
      payment_status: "paid",
      paid_amount: bill.amount,
      paid_date: paidDate,
      payment_method: input.method,
      paid_by_profile_id: input.paidById ?? null,
    })
    .eq("id", input.invoiceId);
  if (error) return { error: error.message };

  await pushVendorExpenseToQuickBooks([input.invoiceId]);

  revalidatePath("/invoices");
  revalidatePath("/spent");
  revalidatePath("/finances/daily-log");
  revalidatePath(`/spent/${input.invoiceId}`);
  return {};
}

const optionalText = (max: number) => z.string().trim().max(max).transform((v) => v || null);
const optionalDate = z.union([z.literal(""), z.string().date()]).transform((v) => v || null);
const billEdit = z.object({
  vendor_name: z.string().trim().min(1).max(200),
  invoice_number: optionalText(100),
  invoice_date: optionalDate,
  due_date: optionalDate,
  terms: optionalText(200),
  trade: optionalText(60),
  amount: z.number().finite().min(-10_000_000).max(10_000_000)
    .refine((v) => v !== 0 && Math.abs(v * 100 - Math.round(v * 100)) < 0.00001),
  description: optionalText(4000),
  notes: optionalText(4000),
});
export type BillEdit = z.input<typeof billEdit>;
export type BillChanges = Partial<z.output<typeof billEdit>> & {
  updated_at?: string;
  paid_amount?: number;
  approved_for_pay_at?: string | null;
};

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/**
 * Fix what a bill says: vendor, number, dates, amount, trade, wording. The job
 * and budget line have their own pickers. Every change keeps the old values in
 * activity_log. Closed months and locked budget lines are refused by the
 * database, the same as everywhere else.
 */
export async function updateBill(
  invoiceId: string,
  expectedUpdatedAt: string,
  input: BillEdit,
): Promise<{ error: string } | { error?: undefined; changes: BillChanges; notice?: string }> {
  const parsed = billEdit.safeParse(input);
  if (!parsed.success || !z.string().uuid().safeParse(invoiceId).success || !expectedUpdatedAt) {
    return { error: "Enter a vendor, real dates and an amount in dollars and cents." };
  }
  // The REAL account, so View-as can't edit as someone else.
  const user = await getUser();
  const editor = user?.realProfile;
  if (!editor || !canManageClientBilling(editor)) return { error: "You don't have access to edit bills." };

  const supabase = await createClient();
  const { data: bill } = await supabase
    .from("invoices")
    .select(`id, project_id, vendor_name, invoice_number, invoice_date, due_date, terms, trade, amount, description, notes,
      paid_amount, payment_status, pay_approval_status, approved_for_pay_at, source, split_group_id,
      quickbooks_id, quickbooks_bill_id, quickbooks_purchase_id, updated_at`)
    .eq("id", invoiceId)
    .maybeSingle();
  if (!bill) return { error: "Bill not found" };
  if (bill.updated_at !== expectedUpdatedAt) return { error: "Someone changed this bill since you opened it. Refresh and try again." };

  const next = parsed.data;
  const fields = Object.keys(next) as (keyof typeof next)[];
  const same = (key: keyof typeof next) =>
    key === "amount" ? Math.round(Number(bill.amount) * 100) === Math.round(next.amount * 100) : (bill[key] || null) === next[key];
  const changed = fields.filter((key) => !same(key));
  if (changed.length === 0) return { changes: {} };

  const amountChanged = changed.includes("amount");
  const vendorChanged = changed.includes("vendor_name");
  const moneyFacts = amountChanged || vendorChanged || changed.includes("invoice_number") || changed.includes("invoice_date");

  // Rows imported FROM QuickBooks are rewritten by the next sync.
  if (bill.source === "quickbooks" && (amountChanged || vendorChanged || changed.includes("invoice_date"))) {
    return { error: "This one came in from QuickBooks, which would change it right back. Fix the vendor, date or amount in QuickBooks." };
  }

  // PMs can't read bank matches, so check with the service role.
  const admin = createAdminClient();
  if (amountChanged) {
    const { data: match, error } = await admin.from("bank_transaction_matches").select("id").eq("invoice_id", invoiceId).limit(1);
    if (error) return { error: "Could not check the bank record. Nothing was changed." };
    if (match?.length) return { error: `The bank already shows this paid at ${usd(Number(bill.amount))}, so the amount can't change.` };
  }

  // The database only checks for duplicates on new bills, not edits.
  const number = billNumberKey(next.invoice_number);
  const family = vendorFamilyToken(next.vendor_name);
  if (number && family && (amountChanged || vendorChanged || changed.includes("invoice_number"))) {
    const { data: others, error } = await supabase
      .from("invoices")
      .select("id, invoice_number, split_group_id")
      .ilike("vendor_name", `${family}%`)
      .eq("amount", next.amount)
      .is("duplicate_of_id", null)
      .neq("id", invoiceId)
      .limit(1000);
    if (error) return { error: "Could not check for a duplicate bill. Nothing was changed." };
    const twin = (others ?? []).some(
      (o) => billNumberKey(o.invoice_number) === number && !(bill.split_group_id && o.split_group_id === bill.split_group_id),
    );
    if (twin) return { error: `${next.vendor_name} #${next.invoice_number} for ${usd(next.amount)} is already entered as another bill.` };
  }

  const changes: BillChanges = Object.fromEntries(changed.map((key) => [key, next[key]]));
  const updates: Record<string, unknown> = { ...changes, updated_at: new Date().toISOString() };
  const notices: string[] = [];

  if (vendorChanged) {
    updates.subcontractor_id = await resolveSubcontractorId(supabase, next.vendor_name);
    updates.vendor_type = resolveVendorType(next.vendor_name);
  }
  if (amountChanged && bill.payment_status === "paid") {
    updates.paid_amount = next.amount;
    changes.paid_amount = next.amount;
  }
  // The approval was for the old vendor and amount.
  const wasApproved = bill.pay_approval_status === "approved" || Boolean(bill.approved_for_pay_at);
  if ((amountChanged || vendorChanged) && bill.payment_status !== "paid" && wasApproved) {
    Object.assign(updates, {
      pay_approval_status: "pending", pay_approved_by: null, pay_approved_at: null,
      approved_for_pay_at: null, approved_for_pay_by: null,
    });
    changes.approved_for_pay_at = null;
    notices.push("Approve it for pay again so Nicole gets the new numbers.");
  }
  if (moneyFacts && (bill.quickbooks_id || bill.quickbooks_bill_id || bill.quickbooks_purchase_id)) {
    const old = [bill.vendor_name, bill.invoice_number && `#${bill.invoice_number}`, bill.invoice_date, usd(Number(bill.amount))].filter(Boolean).join(" ");
    const note = `QuickBooks still has the old version: ${old}. Changed in the app by ${editor.full_name || editor.email}.`;
    updates.notes = [next.notes, note].filter(Boolean).join("\n");
    changes.notes = updates.notes as string;
    notices.push("QuickBooks still has the old version. Nicole needs to fix it there.");
  }

  const { data: saved, error } = await supabase
    .from("invoices")
    .update(updates)
    .eq("id", invoiceId)
    .eq("updated_at", expectedUpdatedAt)
    .select("updated_at, vendor_name, notes")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!saved) return { error: "Someone changed this bill since you opened it. Refresh and try again." };
  // Database rules may tidy the vendor name.
  Object.assign(changes, { updated_at: saved.updated_at, vendor_name: saved.vendor_name, notes: saved.notes });

  const { error: historyError } = await admin.from("activity_log").insert({
    user_id: editor.id,
    action: "vendor_bill_edited",
    entity_type: "invoice",
    entity_id: invoiceId,
    details: {
      before: Object.fromEntries(Object.keys(updates).filter((k) => k in bill).map((k) => [k, bill[k as keyof typeof bill]])),
      after: updates,
    },
  });
  if (historyError) {
    console.error("[updateBill] history not saved", { invoiceId, error: historyError.message });
    notices.push("The change saved, but its history entry did not.");
  }

  revalidatePath("/invoices");
  revalidatePath("/spent");
  revalidatePath("/finances/daily-log");
  revalidatePath(`/spent/${invoiceId}`);
  if (bill.project_id) revalidatePath(`/projects/${bill.project_id}`);
  return { changes, ...(notices.length ? { notice: notices.join(" ") } : {}) };
}
