// Client portal: subcontractor names never reach the client (Jorge, 2026-12-18).
// Schedule titles are written for the office ("John Cosentino: rough plumbing",
// "Marcio (MGL Tile): grout", "Countertop install — Northeast Kitchens"), so the
// portal strips sub company and contact names before the text leaves the
// server. What is left is the work itself: "Rough plumbing", "Grout".
//
// Two rules, on purpose:
//  1. Full company names and full contact names ("Northeast Kitchens",
//     "John Cosentino") are removed wherever they appear.
//  2. A lone first name, surname or nickname ("Marcio", "Chuck Cameron") is
//     removed only when it LEADS the title as the "who" — followed by ":",
//     "(" or a dash. Matching single names anywhere would also erase clients
//     ("walkthrough with Lauren & Jason") and towns ("Peabody").

export interface SubNameRow {
  company_name: string | null;
  contact_name: string | null;
}

// What the office writes on the board instead of the name on file.
const NICKNAMES: Record<string, string[]> = {
  charles: ["Chuck", "Charlie", "Chas"],
  william: ["Bill", "Billy", "Will"],
  robert: ["Bob", "Bobby", "Rob"],
  michael: ["Mike"],
  thomas: ["Tom", "Tommy"],
  richard: ["Rick", "Rich"],
  james: ["Jim", "Jimmy"],
  joseph: ["Joe", "Joey"],
  anthony: ["Tony"],
  steven: ["Steve"],
  stephen: ["Steve"],
  matthew: ["Matt"],
  christopher: ["Chris"],
  jonathan: ["Jon"],
  peter: ["Pete"],
  edward: ["Ed", "Eddie"],
  andrew: ["Andy", "Drew"],
  daniel: ["Dan", "Danny"],
  david: ["Dave"],
  albert: ["Al"],
  jeffrey: ["Jeff"],
  patrick: ["Pat"],
  leonardo: ["Leo"],
};

// Two-word openers that are places or plain words, not a brand on their own.
const GENERIC_PREFIXES = new Set([
  "north shore", "south shore", "essex county", "bay state", "building center",
  "concrete construction", "town line", "first call", "one step", "total help",
  "north atlantic", "atlantic coast", "new england", "american ladders",
]);

// Towns we work in. A sub contact surnamed "Peabody" must not erase the town
// from "Inspection — Final (Peabody)".
const TOWNS = [
  "Peabody", "Danvers", "Salem", "Beverly", "Lynn", "Marblehead", "Gloucester", "Essex",
  "Wenham", "Hamilton", "Topsfield", "Boston", "Swampscott", "Saugus", "Ipswich", "Rowley",
  "Newburyport", "Andover", "Middleton", "Lynnfield", "Manchester", "Rockport", "Wakefield",
  "Reading", "Melrose", "Malden", "Revere", "Nahant", "Georgetown", "Boxford", "Newbury",
];

// All-caps first words that are trades or units, not a company's short name.
const NOT_ACRONYMS = new Set(["HVAC", "LLC", "INC", "LVP", "GPS", "USA"]);

const CORP_SUFFIX = /[,.]?\s+(inc|llc|l\.l\.c|co|corp|corporation|company|ltd)\.?$/i;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Build a scrubber from the subcontractor list. Call once per request. */
export function makeSubNameScrubber(subs: SubNameRow[]) {
  const phrases = new Set<string>(); // removed anywhere, case-insensitive
  const leadNames = new Set<string>(); // removed only in a "who" position
  const acronyms = new Set<string>(); // "BCI", "MGL", "KMK": short forms, case-sensitive

  for (const s of subs) {
    const company = (s.company_name || "").trim();
    const first = company.split(/\s+/)[0]?.replace(/[^A-Za-z]/g, "") ?? "";
    if (company.includes(" ") && /^[A-Z]{3,}$/.test(first) && !NOT_ACRONYMS.has(first)) acronyms.add(first);
    if (company.length >= 4) {
      const noParen = company.replace(/\s*\([^)]*\)\s*/g, " ").trim();
      const core = noParen.replace(CORP_SUFFIX, "").trim();
      for (const c of [company, noParen, core]) if (c.length >= 4) phrases.add(c);
      // "Master Floors Sandg & Repair Inc" is written "Master Floors" on the board.
      // Not for place/generic openers ("North Shore Framing" ≠ "North Shore").
      const words = core.split(/\s+/);
      const shortForm = words.slice(0, 2).join(" ");
      if (words.length >= 3 && !GENERIC_PREFIXES.has(shortForm.toLowerCase())) phrases.add(shortForm);
      // The name in parens too, when it is a business ("Artelectrical LLC") or a
      // person ("Pete D'Eramo"), never a note like "(Painting)" or "(crew)".
      const paren = company.match(/\(([^)]+)\)/)?.[1]?.trim();
      if (paren) {
        const isBusiness = CORP_SUFFIX.test(paren);
        const isPerson = /^[A-Z][\w'’.-]+(\s+[A-Z][\w'’.-]+)+$/.test(paren);
        const cleaned = paren.replace(CORP_SUFFIX, "").trim();
        if ((isBusiness || isPerson) && cleaned.length >= 4) phrases.add(cleaned);
      }
    }
    const contact = (s.contact_name || "").replace(/\([^)]*\)/g, "").replace(/,.*$/, "").trim();
    const parts = contact.split(/\s+/).map((w) => w.replace(/[^A-Za-z'’-]/g, "")).filter((w) => w.length >= 2);
    if (parts.length >= 2) phrases.add(parts.join(" "));
    for (const w of parts) {
      if (w.length < 3 || !/^[A-Z]/.test(w)) continue;
      leadNames.add(w);
      for (const nick of NICKNAMES[w.toLowerCase()] ?? []) leadNames.add(nick);
    }
  }

  for (const town of TOWNS) leadNames.delete(town);

  const byLength = (a: string, b: string) => b.length - a.length;
  const phraseList = [...phrases].sort(byLength).map(escapeRe);
  const leadList = [...leadNames].sort(byLength).map(escapeRe);
  const acronymList = [...acronyms].sort(byLength).map(escapeRe);
  const LEAD = leadList.join("|");
  // A company name may run on with "& Stoneworks" / "and Sons".
  const PHRASE = `(?:${phraseList.join("|")})(?:\\s*(?:&|and)\\s+[A-Z][\\w'’]*)*`;

  const rules: RegExp[] = [];
  if (phraseList.length) {
    // "Tom from MTP Electric", "delivery from Jackson Lumber": take the
    // connecting word (and a leading sub first name) with the company.
    if (leadList.length) {
      rules.push(new RegExp(`(?<![\\w])(?:(?:${LEAD})\\s+){1,2}(?:from|of|with)\\s+${PHRASE}(?![\\w])`, "g"));
    }
    rules.push(new RegExp(`\\s(?:from|of|with|by)\\s+${PHRASE}(?![\\w])`, "gi"));
    rules.push(new RegExp(`(?<![\\w])${PHRASE}(?![\\w])`, "gi"));
  }
  if (acronymList.length) rules.push(new RegExp(`(?<![\\w])(?:${acronymList.join("|")})(?![\\w])`, "g"));
  rules.push(/\(\s*(?:sub|subs|subcontractor)\s*\)/gi);

  const nameRules: RegExp[] = [];
  if (leadList.length) {
    // A name alone in parentheses: "... as one floor (Peter)", "(Peter Master Floor)".
    nameRules.push(new RegExp(`\\s*\\(\\s*(?:${LEAD})(?:\\s+[A-Z][a-z'’-]+){0,2}\\s*\\)`, "g"));
    // Leading "who": one or two name words, then ":" / "(" / a spaced dash,
    // plus the "(Melrose)" company note that rides along with it.
    // Case-sensitive, so "Mark out all studs" is safe (no ":" after it either).
    nameRules.push(
      new RegExp(`^\\s*(?:(?:${LEAD})\\s+)?(?:${LEAD})(?:\\s*\\([^)]*\\))?(?=\\s*[:(]|\\s+[—–-]\\s|\\s*$)`)
    );
    // Trailing "who": "... Danaher Bathroom - Tom", "Plaster — Carmelo".
    nameRules.push(new RegExp(`\\s*[—–/-]\\s*(?:${LEAD})(?:\\s+[A-Z][a-z'’-]+)?\\s*$`));
  }

  const tidy = (t: string) =>
    t
      .replace(/\(\s*[,&+/\-–—:]*\s*\)/g, " ") // emptied "( )"
      .replace(/\s+([,:;.)])/g, "$1")
      .replace(/\(\s*[,;]?\s*/g, "(")
      .replace(/(\s*[&+,/]\s*)+(?=[:;)\-–—]|$)/g, "") // dangling "&" / "+"
      .replace(/\s+(with|by|from|for|and)\s*(?=[:;,)\-–—]|$)/gi, "") // dangling "with"
      .replace(/^[\s:;,.&+/\-–—·]+/, "")
      .replace(/[\s:;,&+/\-–—·]+$/, "")
      .replace(/\s{2,}/g, " ")
      .trim();

  return function scrub(text: string | null | undefined): string {
    if (!text) return "";
    let t = text;
    for (const re of rules) t = t.replace(re, " ");
    // Tidy before the name rules so "Marcio ( ): grout" reads "Marcio: grout".
    if (t !== text) t = tidy(t);
    for (const re of nameRules) t = t.replace(re, "");
    if (t === text) return text;
    t = tidy(t);
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
  };
}
