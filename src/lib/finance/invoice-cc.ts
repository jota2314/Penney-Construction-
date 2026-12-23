/** Office CCs first, then extra clients, without repeats or the person in To. */
export function invoiceCcLine(officeCc: string, clientEmails: (string | null | undefined)[], to?: string | null): string {
  const seen = new Set([to?.trim().toLowerCase()]);
  const out: string[] = [];
  for (const raw of [...officeCc.split(","), ...clientEmails]) {
    const email = raw?.trim();
    if (!email || seen.has(email.toLowerCase())) continue;
    seen.add(email.toLowerCase());
    out.push(email);
  }
  return out.join(", ");
}
