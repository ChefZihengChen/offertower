// How the words of a resume are written down, shared by the check (resume.ts) and the page's own run (tailor-run-core.ts),
// so that what is reviewed, checked and printed is the same text. Plain JavaScript: both of them can also be loaded by a
// plain Node test.

/** What the PDF's standard fonts can draw (WinAnsi: Latin-1 plus curly quotes, dashes and the bullet); the rest is
 *  dropped, so a name written only in Chinese characters prints as nothing. The same set as clean() in pdf.ts. */
export const printable = (s) => (s ?? "").replace(/[^\x20-\x7e\xa0-\xff–—‘’“”•]/g, "").replace(/\s+/g, " ").trim();

/** A line exactly as the PDF will print it: printable(), after line breaks and look-alike marks are written in ways it can draw. */
export const asPrinted = (s) => printable(String(s ?? "").normalize("NFC").replace(/\s+/g, " ").replace(/[‐‑‒−]/g, "-").replace(/…/g, "..."));

// Letters of another script than Latin (Chinese, Cyrillic ...). Accents, curly quotes, dashes, currency signs and the micro sign are not.
const FOREIGN = /(?:(?![\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}])\p{L}\p{M}*)+/gu;
/** The words of a text that are not written in Latin letters; [] when it can stand on an English resume or form. A Greek letter
 *  alone is a symbol. names: an employer, school or project whose name on file has no English; that name may stand as it is. */
export function foreignIn(text, names = []) {
  let s = String(text ?? "").normalize("NFC");
  for (const n of names) if (n?.match(FOREIGN)) s = s.split(n.normalize("NFC")).join(" ");
  return [...new Set(s.match(FOREIGN) ?? [])].filter((w) => !/^\p{Script=Greek}$/u.test(w));
}
/** A question asked in another language may be answered in it: most of its words are in other letters ("Do you speak Mandarin (普通话)?" is English). */
export const askedInForeign = (question) => foreignIn(question).join("").length > (String(question ?? "").match(/\p{Script=Latin}+/gu) ?? []).length;

const ASIDES = [
  /[([（【]\s*(?:(?:the )?(?:job )?(?:posting|job description)\s*[,;:)\]）】]|facts?\s*[#:]?\s*\d)[^)\]）】]*/i,
  /[([（【][^)\]）】]*(?:题目|岗位描述|职位描述|岗位信息|招聘|帖子|事实)[^)\]）】]*/,
  /[([（【][^)\]）】]*\b(?:based on|per|from|according to|stated in|described in|see|source|cites?|cited|ref)\b[^)\]）】]*\b(?:posting|job (?:post|ad|listing|description)|jd|facts?|prompt|question)(?: text| above)?[\s\d#,&.]*[)\]）】]/i,
  /\b(?:based on|according to|per|stated in|described in) (?:the |this |your )?(?:job )?(?:posting|job (?:post|ad|listing)|(?:provided|given|supplied) (?:facts|information)|information (?:given|provided|supplied))\b/i,
  /(?<!\bin )\bfacts? ?#\d+|\bfact_ids?\b/i,
];
/** A note to the reviewer or the user inside an answer ("based on the posting", "(fact 3)"); null when there is none. */
export const asideIn = (text) => { for (const re of ASIDES) { const m = re.exec(String(text ?? "")); if (m) return m[0].replace(/^[([（【]\s*|\s*[)\]）】]$/g, "").trim(); } return null; };

/** What is told of such a line, to the AI and to the user. */
export const IN_ENGLISH = (words) => ({ zh: `「${words.slice(0, 3).join("」「")}」不是英文：简历和申请表答案要用英文写`,
  en: `Not in English: "${words.slice(0, 3).join('", "')}". The resume and the answers are written in English` });
export const NO_ASIDE = (aside) => ({ zh: `「${aside}」是写给审稿人看的旁注，答案里不要写，去掉它`, en: `"${aside}" is a note about where this comes from, an aside the employer must not read: take it out` });

/** The name of the projects entry that carries the publications (the schema is as large as the API accepts, so they travel
 *  as a project and are moved to resume.publications). */
export const PUBS = /^\s*(selected\s+)?publications?(\s*(and|&)\s*(posters|patents|presentations))?\s*$/i;
const flat = (s) => s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[‘’]/g, "'");
/** One publication as it prints: the citation, with its year or status behind it when it does not say it. */
export const citation = (heading, text) => {
  const t = (text ?? "").trim(), tag = (heading ?? "").trim();
  return !tag || flat(t).includes(flat(tag)) ? t : `${t.replace(/[.。]$/, "")} (${tag})`;
};

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2025-09" -> "Sep 2025", "present" -> "Present"; anything else as given. */
export function usDate(d) {
  if (!d) return null;
  if (/^(present|now|current)$/i.test(d.trim())) return "Present";
  const m = /^(\d{4})-(\d{2})/.exec(d);
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : d;
}

/** Words that say something has not happened yet: "expected May 2027", "anticipated", "degree candidate", 预计, 在读. */
export const NOT_YET = /\b(expected|expecting|expects|anticipated|anticipates|anticipating|projected|prospective|candidate|pursuing|in progress|to be (conferred|awarded)|will (graduate|finish|complete)|currently (studying|enrolled))\b|预计|预期|预定|在读|就读中|候选|将于|将在|即将|还没毕业|尚未毕业|未毕业/i;

/** The end of a degree the way the user told it: "Expected May 2027" when they said it is still to come. */
export const endAsTold = (end, statement) => {
  const d = usDate(end);
  return d && d !== "Present" && NOT_YET.test(statement ?? "") ? `Expected ${d}` : d;
};
