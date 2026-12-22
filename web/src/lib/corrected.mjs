// What the user corrected is gone everywhere, not only in the fact they corrected. Facts read from one sentence of an old resume
// all keep that sentence (quote), and a quote backs a resume line: "40,000" made "4,000" in one fact would still be backed by the
// same sentence beside another. So every reader of facts gets them through asCorrected (lib/feed.ts getFacts; lib/resume.ts).
//
// What is on file is never changed by this: a fact the user corrected keeps what it said before in content.was (app/api/facts), and
// the old values are worked out from that each time. Plain JavaScript, so that a plain Node test can load it.
import { simple } from "./han-simple.mjs";
import { MONTHS } from "./resume-text.mjs";

const HAN = /\p{Script=Han}/u;
const YEAR = /^(19|20)\d\d$/;
const low = (s) => String(s ?? "").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[‘’]/g, "'");
const name = (s) => low(s).replace(/\s+/g, " ").trim();
const ONGOING = /\b(?:present|current(?:ly)?|now|ongoing|today)\b|至今|现在|目前|在读|在职/giu;
const isOngoing = (s) => new RegExp(ONGOING.source, "iu").test(String(s ?? ""));

// ---------------------------------------------------------------------------------------------------- where a value stands in a text

const COUNT = "(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion)";
const NUMBER = new RegExp(`\\d[\\d,]*(?:\\.\\d+)?(?:\\s?(?:k|m|bn|b)\\b|\\s*[百千万亿]+)?|[零〇一二两三四五六七八九十百千万亿]+|\\b${COUNT}(?:[\\s-]+${COUNT})*\\b`, "giu");
const ISO = /((?:19|20)\d\d)\s?[-/.年]\s?(\d{1,2})(?!\d)(?:\s?月(?:\s?\d{1,2}\s?日)?|[-/.]\d{1,2}(?!\d))?/g;
const SLASH = /(?<!\d)(\d{1,2})\/((?:19|20)\d\d)/g;
const MONTH_OR_YEAR = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b\.?|(?:19|20)\d\d/gi;
const ym = (y, m) => `${y}-${String(m).padStart(2, "0")}`;
const isMonth = (m) => +m >= 1 && +m <= 12;

/** Every date of a text with its place, read as lib/resume.ts datesIn reads it. keep: what stays when only the month is taken out. */
function dateSpans(text) {
  const out = [];
  for (const m of text.matchAll(ISO)) if (isMonth(m[2])) out.push({ at: m.index, end: m.index + m[0].length, value: ym(m[1], m[2]), keep: m[1] });
  for (const m of text.matchAll(SLASH)) if (isMonth(m[1])) out.push({ at: m.index, end: m.index + m[0].length, value: ym(m[2], m[1]), keep: m[2] });
  let waiting = [];
  for (const m of text.matchAll(MONTH_OR_YEAR)) {
    if (m[1]) { waiting.push(m); continue; }
    for (const w of waiting) out.push({ at: w.index, end: w.index + w[0].length, value: ym(m[0], MONTHS.findIndex((x) => x.toLowerCase() === w[1].toLowerCase()) + 1), keep: "" });
    waiting = [];
    out.push({ at: m.index, end: m.index + 4, value: m[0], keep: "" });
  }
  return out;
}

const tokens = (text) => [...String(text ?? "").matchAll(/[\p{Script=Latin}\p{M}\d+#]+(?:[.,]\d+)*|\p{Script=Han}/gu)].map((m) => ({ t: low(m[0]), raw: m[0], at: m.index, end: m.index + m[0].length }));
const SMALL = new Set("a an the and or of in on at to for with from by as is was were be been i my our we it its this that these those per each".split(" "));
/** The words a text says something with; numbers and dates are looked at on their own. */
const wordsIn = (text) => new Set(tokens(text).filter((x) => !HAN.test(x.t) && !/^\d/.test(x.t) && !SMALL.has(x.t) && !new RegExp(`^${COUNT}$`).test(x.t)
  && (x.t.length > 1 || /[A-Z]/.test(x.raw))).map((x) => x.t));
const alike = (a, set) => set.has(a) || (a.length > 2 && (set.has(`${a}s`) || (a.endsWith("s") && set.has(a.slice(0, -1)))));
/** Chinese has no spaces: two characters side by side stand for a word. */
const pairsIn = (text) => new Set((String(text ?? "").match(/\p{Script=Han}+/gu) ?? []).flatMap((run) => [...run].slice(1).map((c, i) => [...run][i] + c)));

/** The places in a text where something that is gone stands. */
function spansOf(text, gone, tools) {
  const out = dateSpans(text).filter((s) => gone.dates.has(s.value)).map((s) => ({ ...s, value: `d:${s.value}`, keep: gone.dates.has(s.keep) ? "" : s.keep }));
  const iso = [...text.matchAll(ISO)].map((m) => [m.index, m.index + m[0].length]);
  for (const m of text.matchAll(NUMBER)) {
    const at = m.index, end = at + m[0].length;
    if (YEAR.test(m[0]) || iso.some(([a, b]) => at >= a && end <= b)) continue;
    const hit = tools.numbersSaid(m[0]).find((n) => gone.numbers.has(n));
    if (hit) out.push({ at, end, value: `n:${hit}`, keep: "" });
  }
  if (gone.words.size) for (const x of tokens(text)) if (alike(x.t, gone.words)) out.push({ at: x.at, end: x.end, value: `w:${x.t}`, keep: "" });
  if (gone.pairs.size) for (const m of text.matchAll(/\p{Script=Han}+/gu)) for (let i = 0; i + 1 < m[0].length; i++)
    if (gone.pairs.has(m[0].slice(i, i + 2))) out.push({ at: m.index + i, end: m.index + i + 2, value: `w:${m[0].slice(i, i + 2)}`, keep: "" });
  for (const re of [...gone.claims, ...(gone.ongoing ? [ONGOING] : [])]) for (const m of text.matchAll(new RegExp(re.source, "gi")))
    if (m[0].trim()) out.push({ at: m.index, end: m.index + m[0].length, value: `c:${low(m[0])}`, keep: "" });
  return out;
}
/** The text without them. A line break stands in their place, so that what was apart does not become a phrase. */
function without(text, spans) {
  let out = "", at = 0;
  for (const s of [...spans].sort((a, b) => a.at - b.at || b.end - a.end)) {
    if (s.end <= at) continue;
    out += `${text.slice(at, Math.max(at, s.at))}${s.keep || "\n"}`;
    at = s.end;
  }
  return (out + text.slice(at)).replace(/[ \t]*\n\s*/g, "\n").trim();
}

/** The same words of the user's, told by what stands right before or right behind the value in both texts. */
function shared(a, spansA, b, spansB) {
  const ta = tokens(a), tb = tokens(b);
  const around = (ts, s) => ({ before: ts.filter((x) => x.end <= s.at).slice(-2).reverse().map((x) => x.t), behind: ts.filter((x) => x.at >= s.end).slice(0, 2).map((x) => x.t) });
  const like = (x, y) => x.length > 0 && y.length > 0 && x[0] === y[0] && (x.length < 2 || y.length < 2 || x[1] === y[1]);
  return spansB.filter((s) => spansA.some((o) => {
    if (o.value !== s.value) return false;
    const p = around(ta, o), r = around(tb, s);
    return (!p.before.length && !p.behind.length) || like(p.before, r.before) || like(p.behind, r.behind);
  }));
}

// ---------------------------------------------------------------------------------------------------- what is gone

const nothing = () => ({ dates: new Set(), numbers: new Set(), words: new Set(), pairs: new Set(), claims: [], ongoing: false, blind: false });
const isEmpty = (g) => !g.dates.size && !g.numbers.size && !g.words.size && !g.pairs.size && !g.claims.length && !g.ongoing && !g.blind;
const said = (c) => [c.statement, c.org, c.role, c.org_orig, c.role_orig].filter(Boolean).join(" \n ");
const take = (into, from, but) => { for (const x of from) if (!but.has(x)) into.add(x); };

/** What a fact said before and does not say now. */
function goneOf(f, all, tools) {
  const c = f.content, g = nothing(), now = said(c);
  const numbers = (s) => new Set(tools.numbersSaid(String(s ?? "").replace(ISO, " ").replace(SLASH, " ")).filter((n) => !YEAR.test(n)));
  const fields = (x) => tools.datesIn(`${x.start ?? ""} ; ${x.end ?? ""}`);
  for (const w of c.was ?? []) {
    // a fact that was deleted, kept beside the ones read from the same words: its numbers and dates, unless another fact still says them
    const others = w.deleted ? all.filter((x) => name(x.content.org) === name(w.org)).map((x) => `${said(x.content)} ; ${x.content.start ?? ""} ; ${x.content.end ?? ""}`).join("\n") : "";
    const heldDates = new Set([...fields(c), ...tools.datesIn(c.statement), ...tools.datesIn(others)]), own = fields(c);
    take(g.numbers, numbers(said(w)), new Set([...numbers(now), ...numbers(others)]));
    take(g.dates, tools.datesIn(w.statement), heldDates);
    // a date put right in its own box is gone also when the sentence still has it
    for (const k of ["start", "end"]) if (w[k]) take(g.dates, tools.datesIn(w[k]), w.deleted || !c[k] ? heldDates : own);
    if (w.deleted) continue;
    if (isOngoing(w.end) && c.end && !isOngoing(c.end)) g.ongoing = true;
    if (said(w) === now) continue;
    take(g.words, [...wordsIn(said(w))].filter((x) => !alike(x, wordsIn(now))), new Set());
    take(g.pairs, pairsIn(said(w)), pairsIn(now));
    g.claims.push(...tools.claims.flat().filter(([claim, proof]) => claim.test(low(said(w))) && !proof.test(low(now))).map(([, proof]) => proof));
    // told in another script than the sentence it was read from: which of its words are gone cannot be told
    if ((g.words.size || g.pairs.size) && c.quote && w.statement !== c.statement && HAN.test(c.quote) !== HAN.test(w.statement ?? "")) g.blind = true;
  }
  // edited before content.was was kept: what it said then is not on file. A number or a date that is not in the words it was read from
  // tells that it was put right, and then the others of those words are not to be relied on
  if (!(c.was ?? []).some((w) => !w.deleted) && f.confirmed && !c.quote_before && c.quote && name(c.quote) !== name(c.statement)) {
    const mine = numbers(now), read = numbers(c.quote);
    if (read.size && [...mine].some((n) => !read.has(n))) take(g.numbers, read, mine);
    const dates = new Set([...fields(c), ...tools.datesIn(c.statement)]), there = tools.datesIn(c.quote);
    if (there.size && [...dates].some((d) => !there.has(d) && (d.length > 4 ? [...there].some((x) => x.length > 4) : true))) take(g.dates, there, dates);
  }
  return g;
}

/** When the user last put the dates of this fact right (or typed the fact in); "" when they did not. */
function datesSet(f) {
  const states = [...(f.content.was ?? []).filter((w) => !w.deleted), f.content];
  for (let i = states.length - 2; i >= 0; i--) if ((states[i].start || "") !== (states[i + 1].start || "") || (states[i].end || "") !== (states[i + 1].end || "")) return states[i].at ?? "";
  return states.length === 1 && f.confirmed ? String(f.updated_at ?? "") : "";
}
const span = (x) => [x.start ? String(x.start).slice(0, 7).padEnd(7, "-") : "0", !x.end || isOngoing(x.end) ? "9999" : `${String(x.end).slice(0, 7)}~`];
const overlap = (a, b) => { const [s, e] = span(a), [t, u] = span(b); return s <= u && t <= e; };
const PLACES = ["experience", "education", "project"];

/** Facts about one position with other dates than the one the user put right last take its dates (and say so in dates_told, for the
 *  profile page). Two stays at one place, one after the other, are two positions. */
function oneDate(facts, gone, tools) {
  const set = facts.map(datesSet);
  for (const i of facts.map((_, n) => n).filter((n) => set[n] && PLACES.includes(facts[n].kind)).sort((a, b) => (set[a] < set[b] ? -1 : set[a] > set[b] ? 1 : a - b))) {
    const w = facts[i], c = w.content, before = (c.was ?? []).filter((x) => !x.deleted);
    if (!name(c.org) || (!c.start && !c.end)) continue;
    facts.forEach((f, n) => {
      const d = f.content;
      if (n === i || name(d.org) !== name(c.org) || (set[n] && set[n] >= set[i])) return;
      const same = f.kind === w.kind && name(d.role) === name(c.role);
      // one position: the dates of w. Another kind of fact about the place, or another wording of the title: only what the user
      // changed, where it still stands with the value it had
      const one = same && (overlap(d, c) || before.some((b) => overlap(d, b)));
      if (!one && (f.kind === w.kind ? !before.some((b) => b.start && b.end && b.start === d.start && b.end === d.end) : PLACES.includes(f.kind))) return;
      const put = (k) => (!d[k] ? d[k] ?? null : one && c[k] ? c[k] : before.some((b) => b[k] === d[k]) ? c[k] ?? null : d[k]);
      const start = put("start"), end = put("end");
      if (start === (d.start ?? null) && end === (d.end ?? null)) return;
      const told = d.dates_told ?? { start: d.start ?? null, end: d.end ?? null };
      take(gone[n].dates, tools.datesIn(`${told.start ?? ""} ; ${told.end ?? ""}`), tools.datesIn(`${start ?? ""} ; ${end ?? ""}`));
      if (isOngoing(told.end) && !isOngoing(end)) gone[n].ongoing = true;
      Object.assign(d, { start, end, dates_told: { ...told, by: w.id } });
    });
  }
}

/** The facts as everything that prints, checks or shows them to an AI must have them: see the top of this file.
 *  quote: without what the user corrected. quote_before: the quote word for word, when something of it is gone (the profile page shows it,
 *  no AI is given it, and then none of the quote). gone_dates: dates that back no heading any more, though the fact's sentence may still
 *  have them. dates_told: the dates on file, when another fact's count (by). was stays out of it. */
export function asCorrected(given, tools) {
  const facts = given.map((f) => ({ ...f, content: { ...f.content } }));
  const gone = facts.map((f) => goneOf(f, given, tools));
  // the places in each quote first: the dates of one position are settled on top
  const taken = facts.map(() => []);
  facts.forEach((f, i) => {
    if (isEmpty(gone[i])) return;
    const from = [f.content.quote, f.content.quote_before, ...(f.content.was ?? []).flatMap((w) => [w.statement, w.quote])].filter(Boolean).map((t) => [t, spansOf(t, gone[i], tools)]);
    facts.forEach((x, n) => {
      const q = x.content.quote;
      if (!q) return;
      const here = spansOf(q, gone[i], tools), home = !!name(f.content.org) && name(x.content.org) === name(f.content.org);
      // a date of the place is gone from every sentence about the place, also from one it was not read from
      taken[n].push(...(n === i ? here : [...(home ? here.filter((s) => s.value.startsWith("d:")) : []), ...from.flatMap(([t, spans]) => shared(t, spans, q, here))]));
    });
  });
  oneDate(facts, gone, tools);
  facts.forEach((f, n) => {
    const c = f.content, q = c.quote;
    if (q) taken[n].push(...spansOf(q, { ...nothing(), dates: gone[n].dates, ongoing: gone[n].ongoing }, tools));
    const numbers = taken[n].filter((s) => s.value.startsWith("n:")).map((s) => s.value.slice(2));
    const own = new Set(tools.numbersSaid(`${c.statement} ; ${c.org ?? ""} ; ${c.role ?? ""}`));
    if (c.numbers?.length) c.numbers = c.numbers.filter((x) => !tools.numbersSaid(x).some((v) => !own.has(v) && (gone[n].numbers.has(v) || numbers.includes(v))));
    if (q && (taken[n].length || gone[n].blind)) {
      const left = gone[n].blind ? "" : without(q, taken[n]);
      // something of it is still to be read there (written in a way the search above does not know): none of it counts
      const still = left && (tools.numbersSaid(left).some((v) => gone[n].numbers.has(v)) || [...tools.datesIn(left)].some((d) => gone[n].dates.has(d)));
      Object.assign(c, { quote: still || !/[\p{L}\d]/u.test(left) ? null : left, quote_before: q });
    }
    if (gone[n].dates.size || gone[n].ongoing) c.gone_dates = [...gone[n].dates, ...(gone[n].ongoing ? ["present"] : [])];
    delete c.was;
    if (c.merged) c.merged = { id: c.merged.id };   // the two facts as they were stay on file (lib/facts-merge.ts)
  });
  return facts;
}

// ---------------------------------------------------------------------------------------------------- what changed since something was written

const IRREGULAR = Object.fromEntries("led:lead built:build made:make wrote:write written:write ran:run running:run taught:teach held:hold sent:send found:find sold:sell grew:grow grown:grow kept:keep gave:give given:give took:take taken:take drove:drive driven:drive oversaw:oversee overseen:oversee spoke:speak won:win winning:win met:meet bought:buy brought:bring began:begin chose:choose".split(" ").map((x) => x.split(":")));
/** A word without its ending: "cleaned", "cleaning" and "cleans" are one, "analysts" and "analysis" two. */
function root(w) {
  if (IRREGULAR[w]) return IRREGULAR[w];
  const s = w.replace(/ies$/, "y").replace(/ied$/, "y").replace(/(?:ing|ed|es|ly|(?<!s)s|e)$/, "");
  return s.length < 3 ? w : s.replace(/([bdgmnprt])\1$/, "$1");
}
const roots = (s) => new Set(s.split(" ").map(root));
const LEADING = roots("led headed managed supervised oversaw directed spearheaded owned ran drove");
// put beside what was said, these make it less, or turn it round
const LESS = roots("not no never without nor neither none cannot hardly barely nothing failed helped assisted aided supported participated contributed joined observed shadowed watched attended co jointly together alongside under by was were been only just mostly mainly partly partially partial part some few almost nearly tried attempted planned intended hoped learned unfinished mock simulated draft proposed course class rarely once occasionally");
const LESS_ZH = /[不没未无非别帮被由只仅]|参与|参加|协助|辅助|协同|配合|支持|跟着|跟随|旁听|旁观|观摩|学习|共同|一起|合作|联合|部分|一些|少量|几乎|差点|计划|准备|打算|尝试|试图|助理|实习|模拟|课程|作业/g;
const RANK = roots("intern junior assistant trainee volunteer associate deputy senior lead chief head principal director manager vice acting interim co student temporary");
const FILLER = new Set("also then than when while who which what where into over about after before during between both other very just so but not no if can will would could do did does done had has have he she they them his her their you your us me own every each using used use via through within across".split(" "));
/** How many letters apart two words are: one put in, left out, changed, or two side by side the other way round. */
function apart(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
/** A name spelled otherwise: only for an employer's (sameOrg). Of words, two as close as that may be two words ("adapted", "adopted"). */
function misspelt(a, b) {
  const short = Math.min(a.length, b.length), n = apart(a, b);
  return a[0] === b[0] && (n === 1 ? short >= 5 || (short >= 3 && a.length !== b.length) || (short >= 4 && [...a].sort().join("") === [...b].sort().join("")) : n === 2 && short >= 10);
}
const once = (w) => w.replace(/([^aeiou])\1(?=.)/g, "$1");   // "occurred" as "ocured"
const british = (w) => w.replace(/(?<=[a-z]{3}[iy])s(?=e[drs]?$|ing$|ations?$)/, "z").replace(/(?<=[aeiou].*)our(?=s|ed|ing|ite|able|ful|al|$)/, "or").replace(/(?<=[a-z]{3}[^aeg])e(?=ing$)/, "");
/** One English word in two spellings or forms, as far as the letters alone can tell: another ending, "organised" and "organized", "priceing",
 *  a letter doubled in a longer word. "planned" and "planed" are two words, and whatever else is close cannot be told: no. */
function sameWord(a, b) {
  if (a.w !== b.w && once(a.w) === once(b.w)) return Math.min(a.w.length, b.w.length) >= 7 && [a, b].every((u) => (u.w.replace(/(?:ed|ing|ers?|es|s)$/, "").match(/[aeiouy]+/g) ?? []).length > 1);
  return a.root === b.root || british(a.w) === british(b.w);
}
const flat = (s) => simple(low(s)).replace(/n't\b/g, " not");
const UNIT = /\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}+#$€£¥])+(?:[.,]\d+)*%?/gu;
/** A text word by word, a Chinese one character by character, and what each of them is. less: LESS. */
function units(text) {
  const s = flat(text), less = [...s.matchAll(LESS_ZH)].map((m) => [m.index, m.index + m[0].length]);
  return [...s.matchAll(UNIT)].map((m) => {
    const w = m[0], han = HAN.test(w), number = /\d/.test(w);
    return { w: number ? w.replace(/,(?=\d{3})/g, "") : w, root: root(w), han, number, less: han ? less.some(([a, b]) => m.index >= a && m.index < b) : LESS.has(root(w)) };
  }).filter((u) => !/^(?:a|an|the)$/.test(u.w));
}
const COUNTED = new RegExp(`^${COUNT}$`, "i");
/** Is b what a says? A Chinese character for another one is another word, whichever two they are; so is one number for another. */
const same = (a, b) => a.w === b.w || (!a.han && !b.han && !a.number && !b.number && ![a, b].some((u) => COUNTED.test(u.w)) && sameWord(a, b));
/** Does the text of now say all that the text of before says, in the same order: with words spelled otherwise and words added, but none that
 *  make it less? more: which added words are none of those. */
function onlyPutRight(before, now, tools, more = (u) => !u.less) {
  const a = units(before), b = units(now), has = new Set(tools.numbersSaid(now));
  if (tools.numbersSaid(before).some((n) => !has.has(n))) return false;
  // there[j]: all of a so far is within the first j of b
  let there = [true];
  for (let j = 1; j <= b.length; j++) there[j] = there[j - 1] && more(b[j - 1]);
  for (const u of a) {
    const next = [false];
    for (let j = 1; j <= b.length; j++) next[j] = (there[j - 1] && same(u, b[j - 1])) || (next[j - 1] && more(b[j - 1]));
    there = next;
  }
  return there[b.length];
}
const LEGAL = /^(?:inc|llc|ltd|limited|co|corp|corporation|company|group|plc|gmbh|lp|llp)$/, LEGAL_ZH = /(?:股份|有限|责任|集团|公司)+$/;
/** One employer or school written in two ways: "Northwind", "Northwind Foods Inc."; its initials; the user's own spelling of it. */
function sameOrg(a, b) {
  if (!name(a.org) || !name(b.org)) return !name(a.org) && !name(b.org);
  if ([b.org, b.org_orig].some((x) => x && [a.org, a.org_orig].some((y) => y && name(x) === name(y)))) return true;
  const [x, y] = [a.org, b.org].map((s) => units(name(s).replace(LEGAL_ZH, "")).filter((u) => !LEGAL.test(u.w))).sort((p, q) => p.length - q.length);
  if (!x.length || [...x, ...y].some((u) => u.han)) return x.length > 0 && x.map((u) => u.w).join() === y.map((u) => u.w).join();
  return x.every((u, i) => same(u, y[i]) || (!u.number && !y[i].number && misspelt(u.w, y[i].w))) || (x.length === 1 && y.length > 1 && y.filter((u) => !SMALL.has(u.w)).map((u) => u.w[0]).join("") === x[0].w);
}
const sameRole = (was, c, tools) => name(was.role) === name(c.role) || (!!c.role_orig && name(was.role) === name(c.role_orig)) || onlyPutRight(was.role, c.role, tools, (u) => !u.less && !RANK.has(u.root) && !u.han);
/** Does a fact say something else than it did? Whatever cannot be told is yes. Its dates in their own boxes are not looked at. */
const saysOtherwise = (was, c, tools) => !onlyPutRight(was.statement, c.statement, tools) || !sameOrg(was, c) || !sameRole(was, c, tools);

/** The words the user took out of a text and the ones they put in (what stayed: the longest run of the same words in the same order).
 *  null: too long to compare. */
function swapped(before, now) {
  const a = units(before), b = units(now), n = a.length, m = b.length;
  if (n * m > 250_000) return null;
  const d = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) d[i][j] = same(a[i], b[j]) ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1]);
  const out = [], put = [];
  for (let i = 0, j = 0; i < n || j < m;) {
    if (i < n && j < m && same(a[i], b[j])) { i++; j++; }
    else if (j < m && (i === n || d[i][j + 1] >= d[i + 1][j])) put.push(b[j++]);
    else out.push(a[i++]);
  }
  return { out, put };
}
/** A fact says something else than it did, but did these texts (a line and its headings) say all along what it says now: every word the
 *  user put in is in them, and none of the words taken out? A typo put right that the line never had ("finanace", "finance": by the letters
 *  alone that is another word, and the resume said "finance" from the start). Never for what cannot be told from words: a number or a count,
 *  a word that makes it less (though the line has it somewhere), a Chinese character, another employer or title. */
function saidAllAlong(texts, was, c, tools) {
  if (!was?.statement || !c.statement || !sameOrg(was, c) || !sameRole(was, c, tools)) return false;
  const moved = swapped(was.statement, c.statement);
  if (!moved || (!moved.out.length && !moved.put.length)) return false;
  if ([...moved.out, ...moved.put].some((u) => u.number || u.han || u.less || COUNTED.test(u.w))) return false;
  const line = texts.flatMap((x) => units(x));
  return moved.put.every((u) => line.some((x) => x.w === u.w)) && !moved.out.some((u) => line.some((x) => x.w === u.w || x.root === u.root));
}

/** Does the fact, as it is now, say every word of the text by itself? Not told: numbers and dates (lib/resume.ts check looks at those).
 *  heading: a title or a name, which does not have to repeat that the user only helped. */
function bearsOut(text, c, heading) {
  const line = units(text).filter((u) => !u.number && !COUNTED.test(u.w) && (u.less || (!SMALL.has(u.w) && !FILLER.has(u.w)))), runs = flat(text).match(/\p{Script=Han}+/gu) ?? [];
  return line.length > 0 && [c.statement, c.en].some((s) => {
    if (!s) return false;
    const own = [s, c.org, c.role, c.org_orig, c.role_orig].filter(Boolean).join(" \n "), has = units(own), words = new Set(has.map((u) => u.w)), stems = new Set(has.map((u) => u.root)), all = flat(own);
    return runs.every((r) => all.includes(r)) && line.every((u) => u.han || words.has(u.w) || (!LEADING.has(u.root) && stems.has(u.root)))
      && (heading || units(s).every((u) => !u.less || line.some((x) => x.root === u.root)));
  });
}

/** A short name for a text, to tell whether two are the same. */
function mark(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 2654435761); b = Math.imul(b ^ s.charCodeAt(i), 1597334677); }
  return ((a ^ (b >>> 15)) >>> 0).toString(36) + ((b ^ (a >>> 13)) >>> 0).toString(36);
}

/** The facts on file as they were at that moment, without the ones that came later. One that was deleted since is not among them. */
function asOf(onFile, at) {
  return onFile.filter((f) => !(f.created_at > at)).map((f) => {
    const was = f.content.was ?? [], first = was.find((w) => !w.deleted && w.at > at), kept = was.filter((w) => !(w.at > at));
    if (!first) return { ...f, content: { ...f.content, was: kept } };
    const { statement, org, role, start, end, org_orig, role_orig } = first;
    return { ...f, confirmed: kept.some((w) => !w.deleted), updated_at: kept.filter((w) => !w.deleted).at(-1)?.at ?? f.created_at,
      content: { ...f.content, statement, org, role, start, end, org_orig, role_orig, en: null, numbers: statement.match(/\d[\d,]*(?:\.\d+)?%?/g) ?? [], was: kept } };
  });
}

const TOLD = ["statement", "org", "role", "start", "end", "org_orig", "role_orig"];
const toldOf = (id, c) => ({ id, ...Object.fromEntries(TOLD.filter((k) => c[k]).map((k) => [k, c[k]])) });

/** What the user did to their facts since something was written from them at that moment ("at": like content.was at; read: when the facts
 *  for it were read, when that was kept with it). older: the facts as they are now, without the ones added since: those change nothing
 *  that was written before. then: as they were.
 *  A LINE THAT WAS WRITTEN is asked two things, the same for a resume, an answer, and whatever is printed or handed on (lib/resume.ts
 *  issuesNow, app/apply/form-pack.ts). touched: is a fact under it gone, or other than it was, its dates too? Then all that the check says
 *  of it now counts. review: does a fact under it say something else now, and no fact under it says all of the line by itself? Then only the
 *  user can tell whether the line is still right: what the facts say now, and a mark for exactly this line and these words; else null.
 *  ids: the facts it cites, null when that was not kept; lost: facts that are gone and may be among those. held: what some of the facts said
 *  when the user last called the line right, or wrote it (told); that counts then, not what they said when it was first written;
 *  wrote: what they said when it was written, for a line that stays while the rest is written again.
 *  under: the employer it stands under: a fact about another one does not say that it was done there. */
export function changesSince(onFile, at, tools, read = null) {
  // not kept: the facts were read a moment before
  const from = read ?? new Date(Date.parse(at) - 60_000).toISOString(), made = read ?? at, byId = new Map(onFile.map((f) => [f.id, f]));
  const first = new Map(onFile.map((f) => [f.id, (f.content.was ?? []).find((w) => !w.deleted && w.at > from)]));
  // changed, and what it said before was not kept: what it said then is not known
  const unknown = (f) => !first.get(f.id) && !(f.created_at > made) && f.updated_at > made;
  const moved = new Set(onFile.filter((f) => unknown(f) || (first.get(f.id) && saysOtherwise(first.get(f.id), f.content, tools))).map((f) => f.id));
  const dated = (w, c) => ["start", "end"].some((k) => (w[k] || "") !== (c[k] || ""));
  const changed = new Set([...moved, ...onFile.filter((f) => first.get(f.id) && dated(first.get(f.id), f.content)).map((f) => f.id)]);
  const before = onFile.filter((f) => !(f.created_at > made)), older = asCorrected(before, tools), then = asCorrected(asOf(before, from), tools);
  // what a fact is held to may change with another one read from the same words
  const heldTo = (f) => JSON.stringify([f?.content.quote ?? null, f?.content.gone_dates ?? [], f?.content.start ?? null, f?.content.end ?? null]);
  if (changed.size || onFile.some((f) => (f.content.was ?? []).some((w) => w.deleted && w.at > from))) older.forEach((f, i) => { if (heldTo(f) !== heldTo(then[i])) changed.add(f.id); });
  const heldOf = (id, held) => held?.find((h) => h.id === id);
  const other = (id, held) => { const h = heldOf(id, held); return h ? !h.statement || saysOtherwise(h, byId.get(id).content, tools) : moved.has(id); };
  const others = (ids, held) => (ids ?? [...byId.keys()]).filter((id) => byId.has(id) && other(id, held));
  const gone = (ids, held, lost) => (ids ? [] : lost.filter((id) => !heldOf(id, held)));
  return { older, then,
    touched: (id, held) => { const h = heldOf(id, held); return !byId.has(id) || changed.has(id) || (!!h && (other(id, held) || dated(h, byId.get(id).content))); },
    review: (parts, ids, held, { heads = [], lost = [], under = null } = {}) => {
      const all = [...heads.map((x) => [x, true]), ...parts.map((x) => [x, false])].filter(([x]) => x?.trim());
      // a fact whose words changed only where this line said all along what it says now is none of this line's business (saidAllAlong);
      // counted from what the fact said when the line was written, or when the user last called it right
      const now = others(ids, held).filter((id) => !saidAllAlong(all.map(([x]) => x), heldOf(id, held) ?? first.get(id), byId.get(id).content, tools));
      const away = gone(ids, held, lost), on = (ids ? ids.filter((id) => byId.has(id)) : [...byId.keys()]).filter((id) => !under || sameOrg({ org: under }, byId.get(id).content));
      if (!now.length && !away.length) return null;
      if (all.every(([x, heading]) => on.some((id) => bearsOut(x, byId.get(id).content, heading)))) return null;
      return { now: now.map((id) => byId.get(id).content.statement), mark: mark(JSON.stringify([all, now.map((id) => toldOf(id, byId.get(id).content)), away])) };
    },
    wrote: (ids, held) => then.filter((f) => !ids || ids.includes(f.id)).map((f) => heldOf(f.id, held) ?? toldOf(f.id, f.content)),
    told: (ids, held, lost = []) => [...(ids ? [] : held ?? []).filter((h) => !others(ids, held).includes(h.id)), ...(ids ? ids.filter((id) => byId.has(id)) : others(ids, held)).map((id) => toldOf(id, byId.get(id).content)), ...gone(ids, held, lost).map((id) => ({ id }))] };
}

/** A fact that is deleted takes its numbers and dates with it, and the ones the user had put right in it: what has to be kept beside the
 *  others that were read from the same words ([fact id, entries for content.was]). The facts as they are on file. */
export function leftBehind(fact, all, at, tools) {
  const quote = fact.content.quote ?? null;
  const entries = [...(fact.content.was ?? []), fact.content].map((c) => ({ statement: c.statement, org: c.org ?? null, role: c.role ?? null, start: c.start ?? null, end: c.end ?? null, quote, at: c.at ?? at, deleted: true }));
  return all.filter((x) => x.id !== fact.id && x.content.quote).flatMap((x) => {
    const mine = entries.filter((e) => {
      const g = goneOf({ ...x, content: { ...x.content, was: [e] } }, [], tools), there = spansOf(x.content.quote, g, tools);
      return [quote, e.statement].some((t) => t && shared(t, spansOf(t, g, tools), x.content.quote, there).length);
    });
    return mine.length ? [[x.id, mine]] : [];
  });
}
