import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeTradeKey } from "@/lib/trade-key";
import { subContractLockMessage } from "@/lib/subs/agreements";
import { subContractLockedMessage } from "@/lib/sub-portal/statuses";

/**
 * The award itself, for the Subs tab and for Max on the phone. Who may award is checked by whoever calls this.
 * The job link is written first, so a refusal leaves the quote and its rivals exactly as they were.
 */
export async function awardQuoteWith(db: SupabaseClient, quoteId: string, declineOthers: boolean): Promise<{ error: string | null; declinedIds: string[]; projectId: string | null }> {
  const { data: quote } = await db.from("quote_requests").select("id, project_id, trade, subcontractor_id, amount, received_at").eq("id", quoteId).single();
  if (!quote) return { error: "Quote not found", declinedIds: [], projectId: null };
  const projectId = quote.project_id as string | null, fail = (error: string) => ({ error, declinedIds: [], projectId });

  if (projectId && quote.subcontractor_id && quote.amount) {
    const locked = await subContractLockMessage(db, projectId, quote.subcontractor_id);
    if (locked) return fail(locked);
    const { error: linkError } = await db.from("project_subcontractors").upsert(
      {
        project_id: projectId,
        subcontractor_id: quote.subcontractor_id,
        contract_amount: quote.amount,
        // An award puts him on the job for Weekly Close, even if a QR
        // check-in had linked him as visit_only first.
        status: "active",
      },
      { onConflict: "project_id,subcontractor_id" }
    );
    if (linkError) return fail(subContractLockedMessage(linkError) ?? linkError.message);
  }

  const updates: Record<string, unknown> = { status: "accepted" };
  if (!quote.received_at) updates.received_at = new Date().toISOString();
  const { error } = await db.from("quote_requests").update(updates).eq("id", quoteId);
  if (error) return fail(error.message);

  // Decline the losing quotes for the same trade (trades are free text, so
  // match on the normalized key in JS rather than raw equality in SQL).
  let declinedIds: string[] = [];
  if (declineOthers && projectId && quote.trade) {
    const tradeKey = normalizeTradeKey(quote.trade);
    const { data: rivals } = await db.from("quote_requests").select("id, trade, status").eq("project_id", projectId).neq("id", quoteId)
      .in("status", ["just_sent", "awaiting_reply", "received", "in_progress"]);
    declinedIds = (rivals ?? []).filter((r) => normalizeTradeKey(r.trade) === tradeKey).map((r) => r.id as string);
    if (declinedIds.length > 0) await db.from("quote_requests").update({ status: "declined" }).in("id", declinedIds);
  }
  return { error: null, declinedIds, projectId };
}
