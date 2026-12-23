"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { updateBill, type BillChanges } from "@/lib/actions/vendor-bills";

export interface EditableBill {
  id: string;
  vendor_name: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  due_date: string | null;
  terms: string | null;
  trade: string | null;
  amount: number | string | null;
  description: string | null;
  notes: string | null;
  updated_at: string;
}

const toForm = (b: EditableBill) => ({
  vendor_name: b.vendor_name ?? "",
  invoice_number: b.invoice_number ?? "",
  invoice_date: b.invoice_date ?? "",
  due_date: b.due_date ?? "",
  terms: b.terms ?? "",
  trade: b.trade ?? "",
  amount: b.amount == null ? "" : String(b.amount),
  description: b.description ?? "",
  notes: b.notes ?? "",
});

/** Fix what a bill says. The job and budget line keep their own pickers. */
export function EditBillButton({ bill, onSaved }: { bill: EditableBill; onSaved?: (changes: BillChanges) => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState(() => toForm(bill));

  function start() {
    setForm(toForm(bill));
    setError(null);
    setNotice(null);
    setOpen(true);
  }

  async function save() {
    const amount = Number(form.amount.replace(/[$,\s]/g, ""));
    if (!form.amount.trim() || !Number.isFinite(amount)) {
      setError("Enter the amount in dollars and cents.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await updateBill(bill.id, bill.updated_at, { ...form, amount });
      if (result.error !== undefined) {
        setError(result.error);
        return;
      }
      onSaved?.(result.changes);
      router.refresh();
      if (result.notice) setNotice(result.notice);
      else setOpen(false);
    } catch {
      setError("Could not save. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const inputCls = "w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring";
  const field = (key: keyof typeof form, label: string, type = "text") => (
    <label className="block text-xs text-muted-foreground">
      {label}
      <input
        type={type}
        inputMode={key === "amount" ? "decimal" : undefined}
        className={`${inputCls} mt-1 text-foreground`}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
    </label>
  );
  const area = (key: "description" | "notes", label: string) => (
    <label className="block text-xs text-muted-foreground">
      {label}
      <textarea
        rows={2}
        className={`${inputCls} mt-1 text-foreground`}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
    </label>
  );

  return (
    <>
      <Button size="sm" variant="outline" className="h-7 shrink-0 text-xs" onClick={start}>
        <Pencil className="h-3 w-3 mr-1" /> Edit bill
      </Button>
      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{notice ? "Bill saved" : "Edit bill"}</DialogTitle>
          </DialogHeader>
          {notice ? (
            <div className="flex flex-col gap-4">
              <p className="text-sm">{notice}</p>
              <Button onClick={() => setOpen(false)}>Done</Button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {field("vendor_name", "Vendor")}
              <div className="grid grid-cols-2 gap-3">
                {field("amount", "Amount")}
                {field("invoice_number", "Invoice number")}
                {field("invoice_date", "Bill date", "date")}
                {field("due_date", "Due date", "date")}
                {field("trade", "Trade")}
                {field("terms", "Terms")}
              </div>
              {area("description", "Description")}
              {area("notes", "Notes")}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <Button onClick={save} disabled={busy}>
                {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                Save
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
