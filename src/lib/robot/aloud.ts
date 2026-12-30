/** What to read out loud: the names without their links, the first few sentences, and always the question at the end. */
export function aloud(text: string): string {
  const plain = text.replace(/\[([^\]]+)\]\([^)\s]*\)/g, "$1").replace(/\*\*/g, "").trim();
  const parts = plain.split(/\n+/).map((l) => l.replace(/^[-•]\s*/, "").trim()).filter(Boolean);
  const all = parts.flatMap((p) => p.split(/(?<=[.!?:])\s+(?=[A-Z"'$\d])/));
  const out: string[] = [];
  for (const s of all) { if (out.length && out.join(" ").length + s.length > 260) break; out.push(s); }
  const last = all[all.length - 1];
  if (out.length < all.length) out.push(last?.endsWith("?") ? last : "The rest is on your screen.");
  return out.join(" ").slice(0, 600);
}
/** It asked them something, so it listens for the answer. */
export const asks = (text: string) => /\?["')\s]*$/.test(text.trim());
