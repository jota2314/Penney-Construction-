import { drawingRevision } from "@/lib/crew/crew-visibility";

type DrawingFile = { filename: string | null; category: string | null; created_at: string };

const DRAWING_CATEGORIES = new Set(["construction_drawings", "plans"]);
// Designs and plans that were filed under specs or permits by mistake.
const NAMED_DRAWING = /\b(design|drawings?|floor ?plans?|permit set|proposed .*plan)\b/i;
// Phone pictures and real-estate listing pages are not drawings.
const NOT_A_DRAWING = /^(img[\s_-]?\d+|image\s?\d*|photo\s?\d*)\.[a-z]+$|\bzillow\b|\bcustomer concept sketch\b/i;

const spaced = (name: string) => name.replace(/[_-]+/g, " ");

/**
 * Jorge (12/30): a new PM gets just the latest design and drawings. Pass files
 * already through fieldVisibleFiles(), which drops "Old set" files and lower
 * revisions of the same name. This keeps only designs and drawings, and also
 * catches a design reissued under a new name ("Design-R3", then
 * "Client-Design-Presentation-R8"): only the highest revision of it stays.
 */
export function latestDesignAndDrawings<T extends DrawingFile>(files: T[]): T[] {
  const drawings = files.filter((f) => {
    const name = spaced(f.filename ?? "");
    if (NOT_A_DRAWING.test(f.filename ?? "") || NOT_A_DRAWING.test(name)) return false;
    return DRAWING_CATEGORIES.has(f.category ?? "") || NAMED_DRAWING.test(name);
  });

  const design = (f: T) => {
    const rev = drawingRevision(f.filename);
    if (!rev || !/\bdesign\b/.test(rev.series)) return null;
    return { key: rev.series.replace(/\b(client|design|presentation|package|packet)\b/g, " ").replace(/\s+/g, " ").trim(), revision: rev.revision };
  };
  const top = new Map<string, number>();
  for (const f of drawings) {
    const d = design(f);
    if (d) top.set(d.key, Math.max(top.get(d.key) ?? -1, d.revision));
  }
  return drawings
    .filter((f) => {
      const d = design(f);
      return !d || d.revision >= (top.get(d.key) ?? -1);
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}
