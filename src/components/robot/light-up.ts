/** What was just made or changed lights up on the screen that opened, so the person sees it happen. Changes nothing. */
const plain = (s: string | null) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const ROW = "tr, li, article, a, [data-slot=card], [role=row]";
let waiting: { word: string; href: string }[] = [];
let watch: MutationObserver | null = null;
let stop: number | undefined;

/** Words on the screen, or "#id" for a whole part of it. */
function find(word: string): HTMLElement | null {
  if (word.startsWith("#")) return document.getElementById(word.slice(1));
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    if (plain(walk.currentNode.nodeValue) !== word) continue;
    const el = walk.currentNode.parentElement;
    if (!el || el.closest("script, style, option, [data-robot]")) continue;
    const row = el.closest<HTMLElement>(ROW) ?? el;
    if (row.getClientRects().length) return row;
  }
  return null;
}
function show() {
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let last: HTMLElement | null = null, part = false;
  waiting = waiting.filter(({ word, href }) => {
    if (location.pathname + location.search !== href) return true; // The new screen is not up yet.
    const el = find(word);
    if (!el) return true;
    if (!calm) el.animate([{ backgroundColor: "rgb(217 119 6 / 0.45)" }, { backgroundColor: "rgb(217 119 6 / 0.25)", offset: 0.3 }, { backgroundColor: "rgb(217 119 6 / 0)" }], { duration: 2400, easing: "ease-out" });
    last = el;
    part = word.startsWith("#");
    return false;
  });
  (last as HTMLElement | null)?.scrollIntoView({ block: part ? "start" : "center", behavior: calm || part ? "instant" : "smooth" });
  if (!waiting.length) { watch?.disconnect(); watch = null; }
}
export function lightUp(words: string[], href: string) {
  if (!words.length) return;
  waiting = words.map((w) => ({ word: plain(w), href }));
  watch ??= new MutationObserver(show);
  watch.observe(document.body, { childList: true, subtree: true });
  window.clearTimeout(stop);
  stop = window.setTimeout(() => { waiting = []; watch?.disconnect(); watch = null; }, 15_000);
  show();
}
