export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** +19785550101 as people write it. */
export const phoneText = (p?: string | null) => { const d = (p ?? "").replace(/\D/g, "").slice(-10); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : ""; };
/** The hello and the goodbye are put on for him. If he wrote his own, they would be there twice. */
export const bare = (s: string) => s.trim().replace(/^(?:hi|hey|hello)\b[^,.!?\n]{0,40}[,!]\s*/i, "").replace(/[\s,]*\b(?:thanks|thank you|best|regards)(?: again)?[,.!]?\s*(?:[A-Z][a-z]+\.?)?\s*$/, "").replace(/[\s,]*\b(?:Thanks|Thank you|Best|Regards)(?: again)?[,.!]?\s*(?:[A-Z][a-z]+\.?)?\s*$/, "").replace(/^[a-z]/, (c) => c.toUpperCase()).trim() || s.trim();
