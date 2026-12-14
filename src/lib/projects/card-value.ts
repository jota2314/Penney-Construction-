/**
 * The one dollar figure a project card shows: today's price of the job.
 *
 *   base  = locked contract amount, else contract value, else the current
 *           proposal, else the hand-typed estimated value
 *   price = base + approved change orders
 *
 * Same rule the project's Finances tab uses for its budget, so the card and
 * the job page never disagree.
 */

export type CardEstimate = {
  id: string;
  project_id: string | null;
  total_price: number | string | null;
  version: number | null;
  is_option: boolean | null;
  created_at: string | null;
};

/**
 * The proposal that prices the card. Add-on options ("Option: Rockwool",
 * "Option - Fireplace") are saved as their own estimates with a higher
 * version than the base, so "newest estimate" lands on a $4,000 option
 * instead of the $135,000 job. The stamped contract estimate wins, then the
 * newest base (non-option) estimate, then an option only if nothing else exists.
 */
export function pickCardEstimate<T extends CardEstimate>(
  estimates: T[],
  contractEstimateId?: string | null,
): T | null {
  if (estimates.length === 0) return null;
  if (contractEstimateId) {
    const stamped = estimates.find((e) => e.id === contractEstimateId);
    if (stamped) return stamped;
  }
  const newestFirst = [...estimates].sort(
    (a, b) =>
      (Number(b.version) || 0) - (Number(a.version) || 0) ||
      String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")),
  );
  return newestFirst.find((e) => !e.is_option) ?? newestFirst[0];
}

export function projectCardValue(input: {
  contractLockedAt?: string | null;
  contractLockedAmount?: number | string | null;
  contractValue?: number | string | null;
  estimateTotal?: number | string | null;
  estimatedValue?: number | string | null;
  approvedChangeOrders?: number;
}): number | null {
  const base =
    (input.contractLockedAt ? Number(input.contractLockedAmount) : 0) ||
    Number(input.contractValue) ||
    Number(input.estimateTotal) ||
    Number(input.estimatedValue) ||
    0;
  if (!base) return null;
  // Round to cents so summed change orders don't leave float dust.
  return Math.round((base + (input.approvedChangeOrders ?? 0)) * 100) / 100;
}
