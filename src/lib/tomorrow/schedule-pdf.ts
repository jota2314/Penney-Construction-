import "server-only";
import fs from "fs";
import path from "path";
import { jsPDF } from "jspdf";
import { PDF_CHARCOAL, PDF_ORANGE, PDF_WHITE, sanitizeForPdf, type RGB } from "@/lib/pdf/penney-doc";
import type { JobLine, PlanPerson } from "./plan";

/** One job on the sheet: the email's line plus where it is and its Job Board color. */
export interface SheetLine extends JobLine { address: string | null; color: string }

const GREY: RGB = [110, 110, 110];
const LINE: RGB = [222, 222, 222];
const AMBER: RGB = [180, 95, 6];
const AMBER_BG: RGB = [255, 247, 230];
const M = 12;
const BOTTOM = 11;
const LEAD = 4.8;
const PERSON_H = 9.6;

const clean = (s: string) => sanitizeForPdf(s).replace(/\s+/g, " ").trim();
const hex = (c: string): RGB => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as RGB;

/** "Master Floors Inc (Peter)" reads as Peter, with the company under it. */
function personLines(p: PlanPerson): { main: string; sub: string } {
  const m = p.kind === "sub" ? p.name.match(/^(.+?)\s*\(([^()]+)\)$/) : null;
  if (m) return { main: clean(m[2]), sub: clean(m[1]) };
  return { main: clean(p.name), sub: p.kind === "sub" ? "Subcontractor" : "Penney crew" };
}
const initials = (name: string) => {
  const w = name.split(" ").filter(Boolean);
  return ((w[0]?.[0] ?? "") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase();
};

/**
 * The evening schedule as a sheet anybody can read at a glance: one box per
 * job with the place, the work and who goes. Attached to the office email.
 */
export function schedulePdf(day: string, lines: SheetLine[]): Buffer {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "letter" });
  doc.setProperties({ title: `Schedule for ${day}` });
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();
  const w = pw - M * 2;
  const whoX = M + w * 0.65;
  const jobW = whoX - M - 14;
  const whoW = M + w - whoX - 16;
  let y = 0;

  let logo: string | null = null;
  try { logo = fs.readFileSync(path.join(process.cwd(), "public", "logo-email.jpg")).toString("base64"); } catch { /* no logo then */ }

  const text = (s: string | string[], x: number, ty: number, size: number, color: RGB, bold = false, align: "left" | "right" | "center" = "left") => {
    doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size).setTextColor(...color);
    doc.text(s, x, ty, { align });
  };
  const wrap = (s: string, size: number, width: number, bold = false): string[] => {
    doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size);
    return s ? (doc.splitTextToSize(s, width) as string[]) : [];
  };
  const fit = (s: string, size: number, width: number, bold = false) => {
    const rows = wrap(s, size, width, bold);
    return rows.length > 1 ? `${rows[0].replace(/[\s,&]+$/, "")}...` : (rows[0] ?? "");
  };
  const header = () => {
    if (logo) {
      const { width, height } = doc.getImageProperties(`data:image/jpeg;base64,${logo}`);
      const scale = Math.min(34 / width, 18 / height);
      doc.addImage(`data:image/jpeg;base64,${logo}`, "JPEG", pw - M - width * scale, 8, width * scale, height * scale, "logo");
    }
    text("WHO GOES WHERE", M, 14, 10, PDF_ORANGE, true);
    text(clean(day), M, 23, 23, PDF_CHARCOAL, true);
    doc.setFillColor(...PDF_ORANGE).rect(M, 29, w, 1.2, "F");
    y = 33;
  };
  const room = (h: number) => { if (y + h > ph - BOTTOM) { doc.addPage(); header(); } };

  const card = (line: SheetLine, maybe: boolean) => {
    const plan = maybe ? line.proposal : line.final!;
    const work = wrap(clean(plan.work) || "Work continues", 11, jobW);
    const title = wrap(clean(line.job), 14.5, jobW, true);
    const address = line.address ? fit(clean(line.address), 9.5, jobW) : "";
    const left = 7 + title.length * 6 + (address ? 5 : 0) + work.length * LEAD;
    const right = 3.5 + Math.max(plan.people.length, 1) * PERSON_H;
    const h = Math.max(left, right) + 0.5;
    room(h);

    doc.setDrawColor(...(maybe ? AMBER : LINE)).setLineWidth(0.3).setFillColor(...(maybe ? AMBER_BG : PDF_WHITE)).rect(M, y, w, h, "FD");
    doc.setFillColor(...(maybe ? AMBER : hex(line.color))).rect(M, y, 3, h, "F");
    doc.setDrawColor(...LINE).line(whoX - 4, y + 3, whoX - 4, y + h - 3);

    let ty = y + 7.5;
    text(title, M + 7, ty, 14.5, PDF_CHARCOAL, true);
    ty += title.length * 6 - 0.8;
    if (address) {
      text(address, M + 7, ty, 9.5, GREY);
      doc.link(M + 7, ty - 4, jobW, 5, { url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(line.address!)}` });
      ty += 5;
    }
    text(work, M + 7, ty + 1, 11, PDF_CHARCOAL);

    let py = y + 2.8;
    if (!plan.people.length) text("Nobody named", whoX, py + 6, 10.5, GREY);
    for (const p of plan.people) {
      const { main, sub } = personLines(p);
      doc.setFillColor(...(p.kind === "sub" ? PDF_CHARCOAL : PDF_ORANGE)).circle(whoX + 4.2, py + 4.4, 4.2, "F");
      text(initials(main), whoX + 4.2, py + 5.6, 9, PDF_WHITE, true, "center");
      text(fit(main, 12, whoW, true), whoX + 11, py + 4, 12, PDF_CHARCOAL, true);
      text(fit(sub, 8, whoW), whoX + 11, py + 7.8, 8, GREY);
      py += PERSON_H;
    }
    y += h + 2.4;
  };
  const heading = (title: string, note: string, color: RGB) => {
    room(38);
    y += 3;
    text(title, M, y + 3, 11, color, true);
    if (note) text(note, M + doc.getTextWidth(title) + 3, y + 3, 9.5, GREY);
    y += 7;
  };
  const list = (title: string, jobs: string[]) => {
    if (!jobs.length) return;
    const rows = wrap(jobs.map(clean).join("  /  "), 10, w);
    room(8 + rows.length * 4.6);
    y += 3;
    text(title, M, y + 3, 11, GREY, true);
    text(rows, M, y + 8.5, 10, GREY);
    y += 9 + rows.length * 4.6;
  };

  const set = lines.filter((l) => l.status === "confirmed" && l.final);
  const maybe = lines.filter((l) => l.status === "pending" && l.proposal.status === "work");
  const unknown = lines.filter((l) => l.status === "pending" && l.proposal.status === "unknown");
  const off = lines.filter((l) => l.status === "no_work" || (l.status === "pending" && l.proposal.status === "none"));

  header();
  if (!set.length && !maybe.length) { text("Nobody is scheduled.", M, y + 6, 13, PDF_CHARCOAL, true); y += 12; }
  for (const l of set) card(l, false);
  if (maybe.length) {
    heading("NOT CONFIRMED YET", "Don't go until the office says yes.", AMBER);
    for (const l of maybe) card(l, true);
  }
  list("NO PLAN FOUND", unknown.map((l) => l.job));
  list("NOBODY GOING", off.map((l) => l.job));

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    const fy = ph - 7;
    doc.setFillColor(...PDF_ORANGE).circle(M + 1.5, fy - 1, 1.5, "F");
    text("Penney crew", M + 4.5, fy, 8, GREY);
    doc.setFillColor(...PDF_CHARCOAL).circle(M + 27, fy - 1, 1.5, "F");
    text("Subcontractor", M + 30, fy, 8, GREY);
    if (pages > 1) text(`Page ${i} of ${pages}`, pw - M, fy, 8, GREY, false, "right");
  }
  return Buffer.from(doc.output("arraybuffer"));
}
