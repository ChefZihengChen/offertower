// What the user corrected is gone everywhere, not only in the fact they corrected. Facts read from one sentence of an old resume
// all keep that sentence (quote), and a quote backs a resume line: "40,000" made "4,000" in one fact would still be backed by the
// same sentence beside another. So every reader of facts gets them through asCorrected (lib/feed.ts getFacts; lib/resume.ts).
//
// What is on file is never changed by this: a fact the user corrected keeps what it said before in content.was (app/api/facts), and
// the old values are worked out from that each time. Plain JavaScript, so that a plain Node test can load it.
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
const LEADING = new Set("led headed managed supervised oversaw directed spearheaded".split(" ").map(root));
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
/** The same word spelled otherwise. "hired" and "fired", "cost" and "cast", "increased" and "decreased" are not. */
function misspelt(a, b) {
  const short = Math.min(a.length, b.length), n = apart(a, b);
  return a[0] === b[0] && (n === 1 ? short >= 5 || (short >= 3 && a.length !== b.length) || (short >= 4 && [...a].sort().join("") === [...b].sort().join("")) : n === 2 && short >= 10);
}
const contentWords = (s) => [...wordsIn(s)].filter((w) => !FILLER.has(w));
/** The words an earlier statement says something with and the fact does not say now; a spelling put right is none. */
function wordsGone(before, now) {
  const here = contentWords(now), roots = new Set(here.map(root)), was = new Set(contentWords(before).map(root));
  const fresh = here.filter((w) => !was.has(root(w)));
  return contentWords(before).filter((w) => !roots.has(root(w)) && !fresh.some((x) => misspelt(w, x)));
}

/** How many Chinese characters of it are not there any more: one is a typo put right, two are a word. */
function hanLost(before, now) {
  const left = [...String(now ?? "")];
  return [...String(before ?? "")].filter((ch) => { const at = left.indexOf(ch); if (at >= 0) left.splice(at, 1); return HAN.test(ch) && at < 0; }).length;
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

/** What the user did to their facts since something was written from them at that moment ("at": like content.was at). facts: as they are now,
 *  without the ones added since (older): those change nothing that was written before. then: as they were. touched: is it gone, or
 *  does it say something else now? A spelling put right, words added, or the employer written longer is not that. goneIn: the words
 *  of a text that stood in a fact it cites then and stand in none of them now; ids null: not known which, so only in a sentence that
 *  tells what the fact told. */
export function changesSince(onFile, at, tools) {
  // written from facts that were read a moment before
  const read = new Date(Date.parse(at) - 60_000).toISOString(), byId = new Map(onFile.map((f) => [f.id, f]));
  const since = new Map(onFile.map((f) => [f.id, (f.content.was ?? []).filter((w) => w.at > read)]));
  const numbers = (s) => tools.numbersSaid(s).join(), dates = (s) => [...tools.datesIn(s)].join();
  const longer = (a, b) => { const x = name(a), y = name(b); return x === y || (x.length > 3 && y.length > 3 && (x.includes(y) || y.includes(x))) || misspelt(x, y); };
  const words = new Map(onFile.map((f) => [f.id, new Set(since.get(f.id).filter((w) => !w.deleted).flatMap((w) => wordsGone(w.statement, said(f.content))))]));
  const other = (f) => {
    const c = f.content, was = since.get(f.id).filter((w) => !w.deleted);
    // changed before what it said was kept: what it said then is not known
    if (!was.length) return !(f.created_at > at) && f.updated_at > at;
    return words.get(f.id).size > 0 || was.some((w) => numbers(w.statement) !== numbers(c.statement) || dates(w.statement) !== dates(c.statement) || (w.start || "") !== (c.start || "") || (w.end || "") !== (c.end || "")
      || !longer(w.org, c.org) || !longer(w.role, c.role) || hanLost(w.statement, c.statement) > 1);
  };
  const changed = new Set(onFile.filter(other).map((f) => f.id)), any = changed.size > 0 || [...since.values()].some((l) => l.some((w) => w.deleted));
  const before = onFile.filter((f) => !(f.created_at > at)), older = asCorrected(before, tools), then = asCorrected(asOf(before, read), tools);
  // what a fact is held to may change with another one read from the same words
  const held = (f) => JSON.stringify([f?.content.quote ?? null, f?.content.gone_dates ?? [], f?.content.start ?? null, f?.content.end ?? null]);
  if (any) older.forEach((f, i) => { if (held(f) !== held(then[i])) changed.add(f.id); });
  const line = (text) => [...new Map(tokens(text).map((x) => [x.t, { w: x.raw, root: root(x.t) }])).values()];
  const goneIn = (text, ids) => {
    const told = new Set();
    for (const [id, gone] of words) {
      if (!gone.size || (ids && !ids.includes(id))) continue;
      const roots = new Set([...gone].map(root)), now = new Set(contentWords(said(byId.get(id).content)).map(root));
      // who led and does not say so any more did not manage, head or direct it either
      if ([...roots].some((r) => LEADING.has(r)) && ![...now].some((r) => LEADING.has(r))) for (const r of LEADING) roots.add(r);
      if (ids) {
        const others = new Set(ids.filter((x) => x !== id && byId.has(x)).flatMap((x) => contentWords(said(byId.get(x).content)).map(root)));
        for (const x of line(text)) if (roots.has(x.root) && !others.has(x.root)) told.add(x.w);
      } else {
        const was = new Set(since.get(id).filter((w) => !w.deleted).flatMap((w) => contentWords(w.statement).map(root)));
        for (const s of String(text ?? "").split(/(?<=[.!?。！？])\s*|\n/)) {
          const here = line(s), hit = here.filter((x) => roots.has(x.root));
          if (hit.length && here.filter((x) => was.has(x.root) && !roots.has(x.root)).length >= 2) for (const x of hit) told.add(x.w);
        }
      }
    }
    return [...told];
  };
  return { older, then, goneIn, touched: (id) => !byId.has(id) || changed.has(id) };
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
