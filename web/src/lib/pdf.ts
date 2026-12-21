import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import type { Resume, ResumeHeader } from "./types";

// The one-page US Letter resume PDF (PRD F13): selectable text, black and white, one column. The font size steps down
// until everything fits one page. A resume that still does not fit is not a resume to send: makePack trims it
// (fitOnePage) and, if that is not enough, records an issue that blocks the download.
// No imports from this code base but types, so a plain Node test can load it (scripts/resume.test.mjs).

const W = 612, H = 792, M = 36; // points: US Letter, half-inch margins
const SIZES = [10.5, 10, 9.5, 9, 8.5];

// the standard PDF fonts cover Western European text only: keep what they can draw
// WinAnsi (the standard fonts' encoding): Latin-1 plus curly quotes, dashes and the bullet.
// The same set as printable() in resume.ts, which decides whether a header can be printed at all.
const clean = (s: string | null | undefined) =>
  (s ?? "").replace(/[^\x20-\x7e\xa0-\xff–—‘’“”•]/g, "").replace(/\s+/g, " ").trim();

type Op = { text: string; x: number; font: PDFFont; size: number; align?: "right" | "center"; rule?: boolean };
type Line = Op[];
type Fonts = { reg: PDFFont; bold: PDFFont; ital: PDFFont };

/** The width of a text as it is drawn. pdf-lib's own widthOfTextAtSize subtracts kerning, but drawText does not kern, so the
 *  text is wider than it says: a regular run placed after a bold heading ("Classifiers:" + "Train ...") then touched it. */
export const widthOf = (font: PDFFont, text: string, size: number) => [...text].reduce((w, c) => w + font.widthOfTextAtSize(c, size), 0);

function wrap(text: string, font: PDFFont, size: number, width: number) {
  const words = text.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const nx = cur ? `${cur} ${w}` : w;
    if (widthOf(font, nx, size) <= width || !cur) cur = nx;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

function layout(r: Resume, h: ResumeHeader, size: number, f: Fonts) {
  const lines: { ops: Line; gap: number }[] = [];
  const lh = size * 1.22;
  const push = (ops: Line, gap = lh) => lines.push({ ops, gap });
  const pair = (left: string, right: string, font: PDFFont) => push([{ text: left, x: M, font, size }, { text: right, x: W - M, font: f.reg, size, align: "right" }]);
  const section = (title: string) => {
    push([{ text: title.toUpperCase(), x: M, font: f.bold, size: size + 0.5, rule: true }], lh + 5);
  };
  const bullet = (heading: string, text: string) => {
    const head = clean(heading) ? `${clean(heading)}: ` : "";   // a bullet without a heading starts with its sentence
    const indent = M + 10;
    const width = W - M - indent;
    const first = wrap(head + clean(text), f.reg, size, width);
    first.forEach((ln, i) => {
      const ops: Line = i === 0 ? [{ text: "•", x: M + 2, font: f.reg, size }] : [];
      if (i === 0 && head && ln.startsWith(head.trim())) {
        ops.push({ text: head, x: indent, font: f.bold, size });
        ops.push({ text: ln.slice(head.length), x: indent + widthOf(f.bold, head, size), font: f.reg, size });
      } else ops.push({ text: ln, x: indent, font: f.reg, size });
      push(ops);
    });
  };
  const dates = (a: string | null, b: string | null) => clean([a, b].filter(Boolean).join(" – "));

  push([{ text: clean(h.name), x: W / 2, font: f.bold, size: size + 6, align: "center" }], size + 9);
  const contact = clean([h.email, h.phone, h.linkedin, h.website, h.location].filter(Boolean).join("  |  "));
  if (contact) push([{ text: contact, x: W / 2, font: f.reg, size: size - 1, align: "center" }], lh + 2);
  if (r.education.length) {
    section("Education");
    for (const e of r.education) {
      pair(clean(e.school), clean(e.location), f.bold);
      pair(clean(e.degree), dates(e.start, e.end), f.ital);
      for (const d of e.details) wrap(clean(d), f.reg, size - 0.5, W - 2 * M).forEach((ln) => push([{ text: ln, x: M, font: f.reg, size: size - 0.5 }]));
    }
  }
  if (r.experience.length) {
    section("Experience");
    for (const e of r.experience) {
      pair(clean(e.org), clean(e.location), f.bold);
      pair(clean(e.title), dates(e.start, e.end), f.ital);
      for (const b of e.bullets) bullet(b.heading, b.text);
      lines[lines.length - 1].gap += 2;
    }
  }
  if (r.projects.length) {
    section("Projects");
    for (const p of r.projects) {
      pair(clean(p.name) + (p.link ? ` | ${clean(p.link)}` : ""), dates(p.start, p.end), f.bold);
      for (const b of p.bullets) bullet(b.heading, b.text);
    }
  }
  if (r.publications?.length) {
    section("Publications");
    // one citation each, continuation lines indented
    for (const p of r.publications) wrap(clean(p.text), f.reg, size, W - 2 * M - 10).forEach((ln, i) => push([{ text: ln, x: i ? M + 10 : M, font: f.reg, size }]));
  }
  if (r.skills.length) {
    section("Skills");
    for (const s of r.skills) {
      const head = `${clean(s.category)}: `;
      wrap(head + clean(s.items.join(", ")), f.reg, size, W - 2 * M).forEach((ln, i) => {
        if (i === 0) push([{ text: head, x: M, font: f.bold, size }, { text: ln.slice(head.length), x: M + widthOf(f.bold, head, size), font: f.reg, size }]);
        else push([{ text: ln, x: M, font: f.reg, size }]);
      });
    }
  }
  return lines;
}

async function fonts(doc: PDFDocument): Promise<Fonts> {
  return { reg: await doc.embedFont(StandardFonts.TimesRoman), bold: await doc.embedFont(StandardFonts.TimesRomanBold), ital: await doc.embedFont(StandardFonts.TimesRomanItalic) };
}

/** The lines at the largest size that fits one page, or at the smallest size when none does. */
function fit(r: Resume, h: ResumeHeader, f: Fonts) {
  let lines = layout(r, h, SIZES[0], f);
  for (const s of SIZES) {
    lines = layout(r, h, s, f);
    if (lines.reduce((a, l) => a + l.gap, 0) <= H - 2 * M) return { lines, fits: true };
  }
  return { lines, fits: false };
}

/** Does this resume fit one page at the smallest size we print? The header given is the one that will be printed
 *  (a long contact line does not change the count: it never wraps). */
export async function fitsOnePage(r: Resume, h: ResumeHeader) {
  return fit(r, h, await fonts(await PDFDocument.create())).fits;
}

/** The resume cut down to one page: the last bullet of the role or project with the most bullets goes first (the
 *  rules ask for the strongest bullet first, so the last is the weakest), never below one bullet each. Nothing is
 *  rewritten. Returns the resume unchanged when it fits, and as far as it got when even this is not enough. */
export async function fitOnePage(r: Resume, h: ResumeHeader): Promise<Resume> {
  const f = await fonts(await PDFDocument.create());
  let cur = r;
  for (let i = 0; i < 12 && !fit(cur, h, f).fits; i++) {
    const groups = [...cur.experience, ...cur.projects];
    const most = groups.reduce((a, g) => (g.bullets.length > a ? g.bullets.length : a), 0);
    if (most <= 1) break;
    const at = groups.findLastIndex((g) => g.bullets.length === most);
    const cut = <T extends { bullets: unknown[] }>(g: T, k: number): T => (k === at ? { ...g, bullets: g.bullets.slice(0, -1) } : g);
    cur = { ...cur, experience: cur.experience.map((g, k) => cut(g, k)), projects: cur.projects.map((g, k) => cut(g, cur.experience.length + k)) };
  }
  return cur;
}

/** A PDF is never made without a name the fonts can print and an email (P0-3). The routes check first and say so
 *  kindly (headerProblem in resume.ts); this is the last line of defence. */
export class HeaderMissing extends Error {
  constructor() { super("header_missing"); }
}

export async function resumeDoc(r: Resume, h: ResumeHeader) {
  if (!/[A-Za-z]/.test(clean(h.name)) || !clean(h.email).includes("@")) throw new HeaderMissing();
  const doc = await PDFDocument.create();
  doc.setTitle(`${clean(h.name)} - Resume`);
  const { lines } = fit(r, h, await fonts(doc));
  let page = doc.addPage([W, H]);
  let y = H - M;
  for (const l of lines) {
    if (y - l.gap < M) { page = doc.addPage([W, H]); y = H - M; }
    y -= l.gap;
    for (const o of l.ops) {
      const w = widthOf(o.font, o.text, o.size);
      const x = o.align === "right" ? o.x - w : o.align === "center" ? o.x - w / 2 : o.x;
      if (o.text) page.drawText(o.text, { x, y, size: o.size, font: o.font, color: rgb(0, 0, 0) });
      if (o.rule) page.drawLine({ start: { x: M, y: y - 2.5 }, end: { x: W - M, y: y - 2.5 }, thickness: 0.6, color: rgb(0, 0, 0) });
    }
  }
  return { bytes: await doc.save(), pages: doc.getPageCount() };
}

/** The cover letter (lib/cover.ts fullLetter: paragraphs with an empty line between them) as a PDF: the resume's header, then the letter, one US Letter
 *  page with one-inch side margins, the size stepping down until it fits. */
export async function coverDoc(text: string, h: ResumeHeader) {
  if (!/[A-Za-z]/.test(clean(h.name)) || !clean(h.email).includes("@")) throw new HeaderMissing();
  const doc = await PDFDocument.create(), f = await fonts(doc), side = 72;
  doc.setTitle(`${clean(h.name)} - Cover Letter`);
  const contact = clean([h.email, h.phone, h.linkedin, h.website, h.location].filter(Boolean).join("  |  "));
  const set = (size: number) => {
    const lh = size * 1.3, out: { text: string; gap: number; font: PDFFont; size: number }[] = [{ text: clean(h.name), gap: size + 5, font: f.bold, size: size + 4 }];
    if (contact) wrap(contact, f.reg, size - 1.5, W - 2 * side).forEach((ln) => out.push({ text: ln, gap: lh, font: f.reg, size: size - 1.5 }));
    // a line break inside a paragraph stays ("Sincerely," and the name under it)
    for (const p of text.split(/\n\s*\n/)) p.split("\n").map(clean).filter(Boolean).forEach((row, r) => wrap(row, f.reg, size, W - 2 * side).forEach((ln, i) => out.push({ text: ln, gap: !r && !i ? lh * 1.8 : lh, font: f.reg, size })));
    return out;
  };
  const sizes = [11.5, 11, 10.5, 10, 9.5, 9], lines = sizes.map(set).find((x) => x.reduce((a, l) => a + l.gap, 0) <= H - 2 * M - 24) ?? set(9);
  let page = doc.addPage([W, H]), y = H - M - 24;
  for (const l of lines) {
    if (y - l.gap < M) { page = doc.addPage([W, H]); y = H - M; }
    y -= l.gap;
    page.drawText(l.text, { x: side, y, size: l.size, font: l.font, color: rgb(0, 0, 0) });
  }
  return { bytes: await doc.save(), pages: doc.getPageCount() };
}

export async function resumePdf(r: Resume, h: ResumeHeader) {
  return (await resumeDoc(r, h)).bytes;
}
