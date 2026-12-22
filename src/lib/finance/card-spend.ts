// What a Capital One payoff actually bought. The checking account only shows
// one lump payment to the card; the card statement has the purchases behind
// it. Splitting each payoff across the purchases it paid for puts that money
// under Materials, Fuel, Permits and so on, while the total stays the exact
// amount that left the bank.
//
// Pure module: no server imports. All math is in integer cents.

import { FUEL_VENDORS, SPEND_CATEGORIES, isMaterialSupplier } from "./spend-category";

export interface CardRow {
  txn_date: string | null;
  amount: number | string | null;
  direction: string | null;
  description: string | null;
  category_key: string | null;
}

const TEXT_RULES: Array<[RegExp, string]> = [
  [/portable|potty|restroom|dumpster|disposal/i, "site"],
  [/dining|restaurant|ristorante|\bpub\b|\bbar\b|bakery|grocery|chick-fil-a|panera|\btst\*/i, "meals"],
  [/autobody|auto\s+(?:repair|parts|body)|yankee custom|u-haul|e-z\*?pass|\baaa\b|sullivan tire/i, "vehicles"],
  [/apple\.com|scribe|aichat|microso|intuit|ringcentral|polycam|anthropic|openai/i, "software"],
  [/lansing bp|\ba\.?\s?l\.? prime|circle\s?k|stp&shpfuel|danvers gibbs/i, "fuel"],
  [/lynn ladder/i, "tools"],
  [/amzn|amazon|b2b prime|wayfair|best\s?buy|webstaurant|market basket|usps/i, "office"],
  [/bldg product|trusspayments|concrete|fence|appliancepartspros|ereplacementparts/i, "materials"],
];

/** Category for one card line: the saved one first, then the merchant name. */
export function cardCategory(row: Pick<CardRow, "category_key" | "description">): string {
  const saved = row.category_key;
  if (saved && saved !== "cardpay" && SPEND_CATEGORIES[saved]) return saved;
  const text = (row.description ?? "").replace(/homedepot/gi, "home depot");
  if (isMaterialSupplier(text)) return "materials";
  for (const [pattern, key] of TEXT_RULES) if (pattern.test(text)) return key;
  if (FUEL_VENDORS.test(text)) return "fuel";
  return "cardother";
}

/** A payment to the card, as opposed to a refund from a store. */
const isCardPayment = (row: CardRow) =>
  row.direction === "credit" &&
  (row.category_key === "card_payoff" || /\bpymt\b|^payment from|payment thank you/i.test(row.description ?? ""));

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

type Pool = Map<string, number>;

/** Categories with money in them, largest first. One that nets to a refund waits for later purchases. */
function mixOf(pool: Pool) {
  const entries = [...pool.entries()].filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1]);
  return { entries, total: entries.reduce((s, [, c]) => s + c, 0) };
}

/** Split `cents` by the mix. Rounding lands on the largest category so the pieces equal the whole. */
function share(cents: number, mix: ReturnType<typeof mixOf>): [string, number][] {
  const parts = mix.entries.map(([category, c]): [string, number] => [category, Math.round((cents * c) / mix.total)]);
  parts[0][1] += cents - parts.reduce((s, [, c]) => s + c, 0);
  return parts;
}

/**
 * Pay off card purchases the way the card does: purchases (less refunds) build
 * up a balance, each payoff clears its share of that balance, and what it does
 * not cover carries to the next one. When a payoff is bigger than the balance
 * on file (the first ones pay for purchases before the statements start), the
 * extra follows the last 45 days, then the whole card history. With no card
 * statements at all the payoff stays a payoff.
 */
export function splitCardPayoffs(
  payoffs: { day: string; amount: number }[],
  cardRows: CardRow[],
): { day: string; amount: number; category: string }[] {
  const lines = cardRows
    .filter((r) => r.txn_date && !isCardPayment(r))
    .map((r) => ({
      day: r.txn_date!.slice(0, 10),
      cents: (r.direction === "credit" ? -1 : 1) * Math.round(Math.abs(Number(r.amount) || 0) * 100),
      category: cardCategory(r),
    }))
    .sort((a, b) => a.day.localeCompare(b.day));
  const poolOf = (keep: (day: string) => boolean): Pool => {
    const pool: Pool = new Map();
    for (const l of lines) if (keep(l.day)) pool.set(l.category, (pool.get(l.category) ?? 0) + l.cents);
    return pool;
  };

  const out: { day: string; amount: number; category: string }[] = [];
  const balance: Pool = new Map();
  let next = 0;
  for (const payoff of [...payoffs].sort((a, b) => a.day.localeCompare(b.day))) {
    const { day } = payoff;
    for (; next < lines.length && lines[next].day <= day; next++) {
      const l = lines[next];
      balance.set(l.category, (balance.get(l.category) ?? 0) + l.cents);
    }
    const cents = Math.round(payoff.amount * 100);
    const paid: Pool = new Map();
    const add = (parts: [string, number][]) => {
      for (const [category, c] of parts) paid.set(category, (paid.get(category) ?? 0) + c);
    };

    const owed = mixOf(balance);
    const covered = Math.min(cents, owed.total);
    if (covered > 0) {
      const parts = share(covered, owed);
      add(parts);
      for (const [category, c] of parts) balance.set(category, (balance.get(category) ?? 0) - c);
    }
    const extra = cents - covered;
    if (extra > 0) {
      const from = addDays(day, -45);
      let mix = mixOf(poolOf((d) => d > from && d <= day));
      if (!mix.total) mix = mixOf(poolOf(() => true));
      add(mix.total ? share(extra, mix) : [["cardpay", extra]]);
    }
    for (const [category, c] of paid) if (c) out.push({ day, amount: c / 100, category });
  }
  return out;
}
