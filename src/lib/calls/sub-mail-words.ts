/** What Max may never write to a sub by himself: money, a yes to anything, somebody else's price, or a word about our budget. */
const NEVER = /[$€]|\b\d[\d,.]*\s?(k|dollars|bucks)\b|\b(budget|margin|markup|allowance|cheaper|lower your|other (price|quote|bid)|another (sub|plumber|electrician|quote|price|bid)|we accept|accepted|approved|awarded|go ahead|green light|you('ve| have) got the job|you're hired|deposit|payment|pay you)\b|\b(mhr|mhreno|model home|plan (and|&) price)\b|https?:|[\u2013\u2014]/i;
export const safeWords = (s: string) => s.trim().length >= 20 && s.length <= 900 && !NEVER.test(s);

type Ask = { kind: string; job: string; trade: string | null; words: string | null };
export const subjectOf = (a: Ask) => (a.kind === "get_quote" ? `${a.trade ? `${a.trade[0].toUpperCase()}${a.trade.slice(1).replace(/_/g, " ")} price` : "Price"} for ${a.job}` : a.job);
/** pm: the project manager's first name when it is not the sender, so the sub knows who else is reading. */
export const firstMail = (a: Ask, pm: string | null) => [(a.words ?? "").trim(), pm ? `${pm} is running this job and is copied here, so please reply all.` : ""].filter(Boolean).join("\n\n");
export const chaseMail = (a: Ask, times: number) => a.kind === "get_quote"
  ? times < 2 ? `Just checking on your price for ${a.job}. What day can you get it to us? If you need anything from us to finish it, let us know here.` : `We still need your price for ${a.job} so we can set the schedule. If you can't get to this one, no problem, just tell us so we can plan around it.`
  : `Just checking on this one for ${a.job}. Can you let us know today?`;
