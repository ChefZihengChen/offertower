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
/** The words of a text that are not written in Latin letters; [] when it can stand on an English resume or form. One or two Greek
 *  letters ("β", "αβ T cell") are a symbol. names: an employer, school or project whose name on file has no English; that name may stand as it is. */
export function foreignIn(text, names = []) {
  let s = String(text ?? "").normalize("NFC");
  for (const n of names) if (n?.match(FOREIGN)) s = s.split(n.normalize("NFC")).join(" ");
  return [...new Set(s.match(FOREIGN) ?? [])].filter((w) => !/^\p{Script=Greek}{1,2}$/u.test(w));
}
/** A question asked in another language may be answered in it: most of its words are in other letters ("Do you speak Mandarin (普通话)?" is English). */
export const askedInForeign = (question) => foreignIn(question).join("").length > (String(question ?? "").match(/\p{Script=Latin}+/gu) ?? []).length;

// A note points at the posting, the question or the list of facts itself. A posting calendar, information that clients provided, a
// prompt the user wrote for a program are things of the user's work.
const POST = "(?:(?:job )?posting(?!\\s+(?:calendar|schedule|system|board|process|pipeline|tool|site|page|queue|plan|policy|guideline|rule|date|time|frequency|cadence|volume)s?\\b)|job (?:post|ad|listing))";
const ASIDES = [
  /[([（【]\s*(?:(?:the )?(?:job )?(?:posting|job description)\s*[,;:)\]）】]|facts?\s*[#:]?\s*\d)[^)\]）】]*/i,
  /[([（【][^)\]）】]*(?:题目|岗位描述|职位描述|岗位信息|招聘|帖子|事实)[^)\]）】]*/,
  /[([（【][^)\]）】]*\b(?:based on|per|from|according to|stated in|described in|see|source|cites?|cited|ref)\b[^)\]）】]*\b(?:posting|job (?:post|ad|listing|description)|jd|facts?|(?:the|this|your) (?:prompt|question))(?: text| above)?[\s\d#,&.]*[)\]）】]/i,
  new RegExp(`\\b(?:based on|according to|per|stated in|described in) (?:the |this |your )?(?:${POST}|jd|(?:provided|given|supplied) (?:facts|information)|information (?:given|provided|supplied)(?!\\s+(?:by|to|in|from)\\b))(?![A-Za-z])`, "i"),
  /\bas (?:the|this|your) (?:job )?(?:posting|ad|listing|description) (?:says|states|notes|mentions)\b/i,
  /(?<!\bin )\b(?:fact ?#\d+|facts ?#\d+(?=\s*(?:$|[,;.)&]|and\b)))|\bfact_ids?\b/i,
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

/** Words in a date as printed ("Expected May 2027") that say it is still to come. Only for a date field: in a sentence the same
 *  words may be about anything (degreeAhead, jobEndAhead). */
export const NOT_YET = /\b(expected|expecting|expects|anticipated|anticipates|anticipating|projected|prospective|candidate|pursuing|in progress|to be (conferred|awarded)|will (graduate|finish|complete)|currently (studying|enrolled))\b|预计|预期|预定|在读|就读中|候选|将于|将在|即将|还没毕业|尚未毕业|未毕业/i;

// What a sentence about a degree says of its end. "Expected" counts only when it is about the graduation, the degree or its date:
// "a year earlier than expected", "projected 2025 revenue", "pursuing a project", "candidate experience" are about something else.
const MON = "(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?";
const DAY = `(?:(?:early|mid|late|spring|summer|fall|autumn|winter|${MON}|\\d{1,2}(?:st|nd|rd|th)?)[\\s,./-]*){0,3}(?:19|20)\\d\\d(?:[-./]\\d{1,2}(?!\\d))?`;
// behind the date nothing that it describes ("2025 revenue")
const DAY_ENDS = "(?=\\s*(?:$|[^\\sA-Za-z0-9%$]|(?:at|from|with|and|but|while|graduat\\w*|completion|commencement|degree)\\b))";
const DEG = "(?:ph\\.?\\s?d\\b\\.?|doctor(?:ate|al)?\\b|master(?:['’]?s)?\\b|bachelor(?:['’]?s)?\\b|associate['’]s\\b|m(?:\\.\\s?)?(?:sc|eng|ba|fa|ph|ed|s|a)\\b\\.?|b(?:\\.\\s?)?(?:sc|eng|ba|fa|s|a)\\b\\.?|jd\\b|md\\b|degree\\b|diploma\\b)";
// "graduate" as what somebody does, not "graduate workload", "graduate school"
const GRADUATE = "graduate\\b(?=\\s*(?:$|[^\\sA-Za-z]|(?:in|by|on|at|from|with|this|next|early|late|and|but|after|before|around|spring|summer|fall|autumn|winter|" + MON + ")\\b))";
const FINISH_IT = `(?:complete|finish|earn|receive|obtain|get)\\s+(?:(?:the|my|an?|her|his)\\s+)?(?:[\\w.'’-]+\\s+){0,2}\\b${DEG}`;
const ZH_GRAD = "毕业(?!论文|设计|典礼|照|旅行|生|后)";
const ZH_DAY = "(?:19|20)\\d\\d(?:\\s*年(?:\\s*\\d{1,2}\\s*月|[春夏秋冬]季?|底|初|中)?|[-./]\\d{1,2})?";
const ZH_EXPECT = "(?<!比|较|早于|先于|晚于|超出|超过|高于|低于)(预计|预期|预定)";
// The first group of each is the user's word for it. Each of these says it of the graduation, the degree or its date itself.
const AHEAD = [
  `\\b(expected|expecting|expects?|anticipated|anticipating|anticipates?|projected|estimated)\\b(?:\\s+to)?[\\s:,(-]*(?:(?:be|of|my|the|her|his)\\s+)*(?:graduation\\b(?!\\s+rates?)|graduating\\b|${GRADUATE}|conferral|commencement|${FINISH_IT})`,
  `\\b(I['’]ll|will|on track to|set to|due to|scheduled to|going to|plan(?:s|ning)? to|hop(?:es?|ing) to|aim(?:s|ing)? to|intend(?:s|ing)? to)\\s+(?:${GRADUATE}|${FINISH_IT})`,
  `\\b(expected|anticipated)\\b[\\s:,(-]*(?:(?:to (?:complete|finish|end|be (?:completed|conferred|awarded))|completion|end|date|in|by|on|for|around)\\b[\\s:,-]*){0,4}${DAY}${DAY_ENDS}`,
  `(?:^|[,;(–-]\\s*)\\b(projected)\\s+(?:completion\\s+(?:date\\s*)?:?\\s*)?${DAY}${DAY_ENDS}`,
  `\\b${DAY}\\s*[,(–—-]?\\s*\\b(expected|anticipated|projected)\\b(?=\\s*(?:$|[).,;]|graduation))`,
  `\\b(?:${DEG}[^.;,(（]{0,50}|${DAY}\\s*)[(（]\\s*(expected|anticipated|projected|in progress|candidate)\\s*[)）]`,
  `\\b(?:${DEG}[^.;,]{0,50}|${DAY}\\s*),\\s*(expected|anticipated)\\s*(?=$|[.;,])`,
  "\\bgraduation\\s+(?:(?:is|date)\\s+)*(expected|anticipated|projected)\\b",
  `\\b${DEG}(?:\\s*(?:,|in|of)\\s+[A-Za-z&][A-Za-z &/-]{1,50}?)?\\s+(candidate)\\b(?!\\s+(?:for\\s+(?:the\\s+)?(?:student|class|council|president|board|office|award|prize|role|job)|interview|experience|screening|selection))`,
  `\\b(candidate)\\s*(?:,|for|in)?\\s*(?:(?:the|an?|my)\\s+)?(?:degree of\\s+)?\\b${DEG}`,
  `\\b(pursuing)\\s+(?:(?:an?|the|my|his|her|their)\\s+)?(?:[\\w-]+\\s+){0,2}\\b${DEG}`,
  `\\b${DEG}[^.;]{0,40}\\b(in progress)\\b(?=\\s*(?:$|[^\\sA-Za-z]))`,
  `\\b(currently (?:studying|enrolled))\\b[^.;]{0,30}\\b${DEG}`,
  `\\b${DEG}[^.;]{0,40}\\b(to be (?:conferred|awarded))\\b`,
  "\\b((?:not yet|yet to|(?:have|has) not(?: yet)?|haven['’]t(?: yet)?) graduated?)\\b",
  `${ZH_EXPECT}[^，。；,;]{0,60}(?:${ZH_GRAD}|学位|完成学业)`,
  `${ZH_EXPECT}(?:于|在|到|将|是|：|:|\\s)*${ZH_DAY}\\s*(?=$|[，。；、,;.)）]|取得|获得|拿到|完成|结束|授予)`,
  "(?:毕业|(?:19|20)\\d\\d\\s*(?:年(?:\\s*\\d{1,2}\\s*月)?)?)\\s*[（(，,]?\\s*(预计|预期|预定)(?=\\s*(?:$|[)），,。；;]))",
  "(?:硕士|博士|本科|学士|研究生|大专|学位)[^，。；,;]{0,10}(在读|就读中)(?!期间|时|阶段)",
  "(还没毕业|尚未毕业|未毕业|没有毕业)",
  `(将于|将在|即将|计划|打算|准备|争取|(?<![生协员大晚年社])会)[^，。；,;]{0,60}(?:${ZH_GRAD}|学位)`,
  "(?:硕士|博士|学士|学位)\\s*(候选)",
].map((s) => new RegExp(s, "i"));
/** The words of a degree that is already held. */
export const HELD = /\b(graduated|graduate of|alumn(a|us|i|ae)|conferred)\b|\b(earned|completed|received|holds?|obtained)\s+(an?\s+|my\s+|the\s+|his\s+|her\s+|their\s+)?(degree|diploma|master'?s?|bachelor'?s?|doctorate|m\.?\s?s|m\.?\s?a|b\.?\s?s|b\.?\s?a|ph\.?\s?d|mba)\b/i;
const FINISHED = /(?<!\b(?:to be|be|have|not|not yet|yet to be|until|once|when|after) )\b(?:graduated|conferred)\b|已(?:经)?[^，。；,;]{0,12}(?:毕业|取得|获得|拿到)/i;
// "a year earlier than expected", "比预期提前一年": a way of comparing, which says nothing of what is to come
const COMPARED = /\b(?:than|as)\s+(?:(?:was|is|had been|originally|first)\s+)*(?:expected|anticipated|projected|planned|scheduled)\b|(?:比|较|早于|先于|晚于|超出|超过|高于|低于|好于)(?:原来?)?(?:预计|预期|预定|计划)/gi;
// "originally expected 2023", "原预计2023年毕业": what was once expected, so no longer
const ONCE = /\b(?:originally|initially|previously|formerly|first|once|was|were|had been)\s+(?:\w+\s+)?(?:expected|anticipated|projected|planned|scheduled|due|set|to graduate|supposed)\b|(?:原(?:本|来|先)?|本来|曾(?:经)?|当初)(?:是)?(?:预计|预期|预定|计划|打算|定于|定在|定|应)/i;
// Any word that may mean "not yet". With one of these and nothing clearer, neither way of writing the date is put right or refused by the app.
const MAYBE = new RegExp(`(?<!\\bthe )\\b(?:expected|anticipated)\\b|\\b(?:expect(?:s|ing)?|anticipat(?:es?|ing)|graduating|in progress|will|on track|set to|due|scheduled|plan(?:s|ned|ning)? (?:to|for)|going to|hop(?:es?|ing) to|aim(?:s|ing)? to|intend(?:s|ing)? to|est(?=\\.)|estimated|studying|enrolled|current(?:ly)?|now|upcoming|to be|not yet|yet to|have not|has not|(?:first|second|third|fourth|fifth|final|\\d(?:st|nd|rd|th))[- ]year|sophomore|junior|senior)\\b|['’]ll\\b|n['’]t\\b|\\bstudent\\b(?!\\s+(?:council|union|government|body|assistant|club|association|organi[sz]ation|athlete))|${ZH_EXPECT.replace("预计|预期|预定", "预计|预定")}|计划|打算|准备|争取|将于|将在|即将|在读(?!期间|时|阶段)|就读|正在|目前|现在|明年|后年|今年|还没|尚未|未毕业|候选(?!人)|年级|[研博大][一二三四五](?!次)|读(?!完|过|书|取|懂|者|期间)|(?<![生协员大晚年社])会在`, "i");

// the degrees a text names; a state ("Boston, MA") and a form of address ("Ms. Chen") are none
const LEVEL = [["doctor", /\b(?:ph\.?\s?d|doctor(?:ate|al)?)\b|博士(?!后)/gi],
  ["master", /\b(?:master(?:['’]?s)?|m(?:\.\s?)?(?:sc|eng|ba|fa|ph|ed|s|a)|(?:graduate|advanced) (?:degree|program|studies))\b|硕士|研究生(?!院)/gi],
  ["bachelor", /\b(?:bachelor(?:['’]?s)?|b(?:\.\s?)?(?:sc|eng|ba|fa|s|a))\b|本科|学士/gi], ["associate", /\bassociate(?:['’]s)? (?:degree|of|in)\b|大专|专科/gi], ["professional", /\b(?:J\.?D|M\.?D)\b/g]];
const FIELD = /^\.?\s*(?:degree\s+)?(?:of\s+(?:science|arts|engineering|business administration|philosophy|education|fine arts)\s*(?:\([^)]*\)\s*)?)?(?:in|of)\s+([a-z]+)/i;
function degreesIn(s) {
  const out = new Set();
  for (const [level, re] of LEVEL) {
    const fields = new Set();
    for (const m of s.matchAll(re)) {
      const rest = s.slice(m.index + m[0].length);
      if (/^(?:Ms|Ma|Ba|Md)$/.test(m[0]) || (/^M[AD]$/.test(m[0]) && /(?<!University|College|Institute|School)(?:^|\s|,)[A-Z][a-z.]+,?\s*$/.test(s.slice(0, m.index)) && !/^\s+(?:in|of|degree|candidate)\b/.test(rest))) continue;
      out.add(level);
      const field = FIELD.exec(rest)?.[1]?.toLowerCase();
      if (field) fields.add(field);
    }
    if (fields.size > 1) out.add(`another ${level}`);
  }
  return out;
}

/** What the user said of one degree, for everything that writes or checks its date. word: their word for "still to come", only when the
 *  fact tells of one degree and the word is about the graduation, the degree or this very date: the app then prints "Expected", and a
 *  resume without it is refused. unsure: something may mean it, or the fact tells of two degrees, or of what was once expected: the date
 *  is printed as it is on file, neither way is refused, and the reviewer judges. Neither: nothing says it, so "Expected" is refused.
 *  A date that has passed is no reason by itself. degree, end: the fact's own fields. */
export function degreeAhead(statement, degree = "", end = "") {
  const s = String(statement ?? "").replace(COMPARED, " "), done = FINISHED.test(s) || HELD.test(s), once = ONCE.test(s);
  const m = AHEAD.map((re) => re.exec(s)).find((x) => x?.[1]);
  const several = new Set([...degreesIn(s), ...degreesIn(String(degree ?? ""))]).size > 1;
  const years = m?.[0].match(/(?:19|20)\d\d/g) ?? [], year = /(?:19|20)\d\d/.exec(end ?? "")?.[0];
  if (m && !done && !once && !several && (!years.length || !year || years.includes(year))) return { word: m[1], unsure: false };
  return { word: null, unsure: !!m || once || (!done && MAYBE.test(s)) };
}

/** The date a user gave as the expected end of a job or a project, as written ("expected to end Aug 2027", "2027年8月结束（预计）"); null
 *  when they gave none. What was expected or projected in the work ("projected 2025 revenue") is not that. */
const JOB_AHEAD = [
  `(?<!\\b(?:than|as) )\\b(?:expected|anticipated|projected)\\s+(?:to\\s+(?:end|finish|complete|conclude|be completed|run (?:until|through|to))|end(?:\\s+date)?|completion|finish)\\b[^.;]{0,20}?(${DAY})`,
  `(?<!\\b(?:than|as) )\\b(?:expected|anticipated)\\b[\\s:,(-]*(?:(?:in|by|until|through)\\s+)?(${DAY})(?=\\s*(?:$|[).,;]))`,
  `\\b(${DAY})\\s*[,(–—-]?\\s*\\b(?:expected|anticipated)\\b(?=\\s*(?:$|[).,;]))`,
  `${ZH_EXPECT.replace("(预计|预期|预定)", "(?:预计|预期|预定)")}(?:于|在|到|将|\\s)*(${ZH_DAY})(?:[^，。；,;]{0,6}(?:结束|完成|离职|截止|收尾)|\\s*(?:$|(?=[，。；,;)）])))`,
  `(${ZH_DAY})[^，。；,;（(]{0,6}[（(，,\\s]*(?:预计|预期|预定)(?=\\s*(?:$|[)），,。；;]))`,
].map((s) => new RegExp(s, "i"));
export const jobEndAhead = (statement) => { const s = String(statement ?? "").replace(COMPARED, " "); return ONCE.test(s) ? null : JOB_AHEAD.map((re) => re.exec(s)?.[1]).find(Boolean) ?? null; };
/** Does anything in it leave open whether the job has ended? Then "Expected" is not refused; the reviewer judges. */
export const jobEndOpen = (statement) => { const s = String(statement ?? "").replace(COMPARED, " "); return ONCE.test(s) || MAYBE.test(s) || /\b(?:until|through|ending|finishing)\b|合同|做到|到期/i.test(s); };

/** The end of a degree the way the user told it: "Expected May 2027" when they said it is still to come (degreeAhead). */
export const endAsTold = (end, statement, degree = "") => {
  const d = usDate(end);
  return d && d !== "Present" && degreeAhead(statement, degree, end).word ? `Expected ${d}` : d;
};
