"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { UserPlus } from "lucide-react";
import { BottomSheet, BottomSheetBody, BottomSheetContent, BottomSheetDescription, BottomSheetFooter, BottomSheetHeader, BottomSheetTitle } from "@/components/ui/bottom-sheet";
import { addProjectClient, setProjectClientInvoiceCc } from "@/lib/actions/customers";
import type { Customer } from "@/types/database";

export type ExtraClient = Customer & { link_id: string; cc_invoices: boolean };

const BLANK = { first_name: "", last_name: "", email: "", phone: "", cc_invoices: true };

/** Other clients on the job, and whether each is copied on its invoices. */
export function ProjectClients({ projectId, clients, canEdit }: { projectId: string; clients: ExtraClient[]; canEdit: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState(BLANK);

  if (!canEdit && clients.length === 0) return null;

  async function add() {
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await addProjectClient({ projectId, ...form });
      if (result.error) { setError(result.error); return; }
      if (result.linkedExisting) setNotice(`${result.linkedExisting} was already a customer, so that record was used.`);
      setOpen(false); setForm(BLANK); router.refresh();
    } catch { setError("Could not save. Refresh before trying again."); }
    finally { setBusy(false); }
  }

  async function toggle(client: ExtraClient, cc: boolean) {
    setBusy(true); setError(null);
    try {
      const result = await setProjectClientInvoiceCc(client.link_id, projectId, cc);
      if (result.error) setError(result.error); else router.refresh();
    } catch { setError("Could not save. Refresh before trying again."); }
    finally { setBusy(false); }
  }

  const field = "mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm";
  return (
    <>
      {clients.map((client) => (
        <div key={client.link_id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate">+ {client.first_name} {client.last_name}</span>
          {client.email && <a href={`mailto:${client.email}`} className="max-w-[240px] truncate text-amber-500 hover:underline">{client.email}</a>}
          {canEdit && client.email ? (
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={client.cc_invoices} disabled={busy} onChange={(e) => toggle(client, e.target.checked)} />
              CC on invoices
            </label>
          ) : client.cc_invoices && <span>CC on invoices</span>}
        </div>
      ))}
      {canEdit && (
        <button type="button" onClick={() => { setError(null); setOpen(true); }} className="inline-flex items-center gap-1.5 text-amber-500 hover:underline">
          <UserPlus className="h-3.5 w-3.5" /> Add client
        </button>
      )}
      {notice && <span>{notice}</span>}
      {!open && error && <span role="alert" className="text-red-400">{error}</span>}
      <BottomSheet open={open} onOpenChange={(value) => { if (!busy) setOpen(value); }}>
        <BottomSheetContent>
          <BottomSheetHeader>
            <BottomSheetTitle>Add client</BottomSheetTitle>
            <BottomSheetDescription>Another person on this job, like a spouse or daughter. The main client stays the same.</BottomSheetDescription>
          </BottomSheetHeader>
          <BottomSheetBody className="space-y-3">
            <label className="block text-sm">First name<input className={field} value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} /></label>
            <label className="block text-sm">Last name<input className={field} value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} /></label>
            <label className="block text-sm">Email<input type="email" className={field} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label className="block text-sm">Phone (optional)<input type="tel" className={field} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.cc_invoices} onChange={(e) => setForm({ ...form, cc_invoices: e.target.checked })} /> CC on invoices</label>
            {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
          </BottomSheetBody>
          <BottomSheetFooter>
            <button type="button" disabled={busy || !form.first_name.trim() || !form.email.trim()} onClick={add} className="w-full rounded-lg bg-amber-500 px-3 py-2.5 text-sm font-semibold text-black disabled:opacity-50">
              {busy ? "Saving…" : "Add client"}
            </button>
          </BottomSheetFooter>
        </BottomSheetContent>
      </BottomSheet>
    </>
  );
}
