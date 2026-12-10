// What each town charges for a residential building permit, and which portal
// it files through. Every rate here came from permits Penney actually paid
// (see work/permits/towns.json for the evidence); a town with no clean rate is
// left out and shows "fee not on file" instead of a guess.

export type PermitPortal = "opengov" | "permitlink" | "manual";

interface TownRule {
  portal: PermitPortal;
  /** Dollars per $1,000 of contract value. */
  perThousand?: number;
  /** Flat dollars added on top. */
  flat?: number;
  /** Town rounds the contract value up to the next $1,000 first. */
  roundUp?: boolean;
  /** True when read from the town's own schedule or reconciled to the dollar. */
  verified?: boolean;
}

const TOWNS: Record<string, TownRule> = {
  peabody: { portal: "opengov", perThousand: 15, flat: 10, verified: true },
  beverly: { portal: "opengov", perThousand: 15 },
  salem: { portal: "opengov", perThousand: 15 },
  swampscott: { portal: "opengov", perThousand: 15 },
  danvers: { portal: "opengov" },
  essex: { portal: "opengov" },
  gloucester: { portal: "opengov" },
  reading: { portal: "opengov" },
  "north andover": { portal: "opengov" },
  wenham: { portal: "permitlink", perThousand: 7, flat: 12, roundUp: true, verified: true },
  hamilton: { portal: "permitlink", perThousand: 10 },
  marblehead: { portal: "manual", perThousand: 15, verified: true },
  lynn: { portal: "manual", perThousand: 18 },
  lynnfield: { portal: "manual", perThousand: 12 },
};

/** "South Hamilton" and "Town of Hamilton, MA" both resolve to hamilton. */
export function townKey(name: string | null | undefined): string | null {
  const n = (name ?? "")
    .toLowerCase()
    .replace(/\b(city|town) of\b/g, "")
    .replace(/,?\s*ma\b.*$/, "")
    .replace(/[^a-z ]/g, "")
    .trim();
  if (!n) return null;
  if (TOWNS[n]) return n;
  const hit = Object.keys(TOWNS).find((k) => n.endsWith(` ${k}`) || n.startsWith(`${k} `));
  return hit ?? null;
}

export function portalForTown(name: string | null | undefined): PermitPortal {
  const key = townKey(name);
  return key ? TOWNS[key].portal : "manual";
}

/** Permit fee before the portal's card fee. Null when the town's rate is not on file. */
export function estimatePermitFee(
  town: string | null | undefined,
  contractValue: number,
): { fee: number; basis: string } | null {
  const key = townKey(town);
  const rule = key ? TOWNS[key] : null;
  if (!rule?.perThousand || !(contractValue > 0)) return null;
  const thousands = rule.roundUp ? Math.ceil(contractValue / 1000) : contractValue / 1000;
  const fee = Math.round((thousands * rule.perThousand + (rule.flat ?? 0)) * 100) / 100;
  const basis =
    `$${rule.perThousand} per $1,000` +
    (rule.flat ? ` + $${rule.flat}` : "") +
    (rule.verified ? "" : " (from past permits, confirm on the portal)");
  return { fee, basis };
}
