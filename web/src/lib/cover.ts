// The cover letter as text. The AI writes only the letter's own paragraphs (kept in packs.answers under COVER_KEY, checked and reviewed like every
// other written answer); the greeting, the closing and the name are put around them here, so they are never something an AI said.
// No imports, so a plain Node test and the page can both load it.

export const COVER_KEY = "cover_letter";
export const MAX_COVER = 3500;
export const COVER_LABEL = { zh: "求职信（cover letter）", en: "Cover letter" };

const GREETING = /^(?:dear\b[^\n]{0,80}|to whom it may concern|hello|hi)[,:]?$/i;
const CLOSING = /^(?:sincerely|best|best regards|kind regards|warm regards|regards|respectfully|yours (?:sincerely|truly|faithfully)|thank you)[,.]?$/i;

/** The paragraphs of a text: one line each, marks nobody sees and stray spaces out. */
export const paragraphs = (s: string) => s.replace(/\r/g, "").split(/\n\s*\n|\n/).map((p) => p.replace(/[ \t\u00a0]+/g, " ").trim()).filter(Boolean);

/** The letter without a greeting and a closing the AI wrote although it was told not to: from a closing line on, everything goes (the name under it too). */
export function bodyOf(text: string): string {
  let ps = paragraphs(text);
  // "Dear Hiring Team, I am applying ..." on one line: only the greeting goes
  if (ps.length) ps[0] = ps[0].replace(/^dear [^,.\n]{1,60},\s+(?=\S)/i, "");
  if (ps.length && GREETING.test(ps[0])) ps = ps.slice(1);
  const end = ps.findIndex((p, i) => i > 0 && ps.length - i <= 3 && CLOSING.test(p));
  return (end > 0 ? ps.slice(0, end) : ps).join("\n\n");
}

/** What the two files are called when they are downloaded or attached. */
export function fileNames(name: string | null | undefined, company: string | null | undefined) {
  const plain = (s: string) => s.replace(/[^A-Za-z0-9]+/g, ""), who = plain(name || "Resume"), co = plain(company ?? "");
  return { resume: `${who}_Resume${co ? "_" + co : ""}.pdf`, cover: `${who}_Cover_Letter${co ? "_" + co : ""}.pdf` };
}

/** The whole letter as it is sent: greeting, the paragraphs, closing and the user's name. */
export function fullLetter(body: string, name: string): string {
  const text = bodyOf(body);
  return text ? `Dear Hiring Team,\n\n${text}\n\nSincerely,\n${name.trim()}` : "";
}
