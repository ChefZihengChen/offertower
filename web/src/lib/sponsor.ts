import "server-only";
import { one } from "./db";
import type { SponsorDetail } from "./types";

// Sponsorship status of a job the user pasted (PRD "担保分档"), the same rules as pipeline/sponsor.py: what the JD
// says first (citizens only, will not sponsor, sponsors), then the employer's filing history.

const STRONG = 10;
const SUFFIX = /\b(incorporated|inc|llc|l l c|corp|corporation|co|company|ltd|limited|lp|llp|pllc|plc|pc|pa|na|n a|usa|us|u s|america|americas|holdings?|group|the|opco|international|intl)\b/g;
const NO_SPONSOR = /(not|unable to|cannot|can't|won't|will not|do not|does not|are not able to)\s+(?:be able to\s+)?(?:provide|offer|sponsor|support)[^.]{0,60}(sponsor|visa)|without (?:\w+ ){0,5}?sponsorship|\b(?:not|unable to|cannot|can't|won't|don't|doesn't)\s+(?:be able to\s+)?sponsor\b|\bno (?:work )?(?:visa )?(?:or work permit )?sponsorship|not eligible for (?:visa )?sponsorship|sponsorship (?:is )?not (?:available|offered|provided)/i;
const YES_SPONSOR = /(?:will|can|able to|happy to|do|does|may)\s+(?:consider\s+)?(?:provide\s+|offer\s+)?sponsor(?:ship)?\b|visa sponsorship (?:is )?(?:available|offered|provided)|sponsorship available|we sponsor|open to sponsoring|h-?1b sponsorship (?:is )?(?:available|provided)|\boffers? (?:h-?1b |visa )?sponsorship/i;
const CLEAR = String.raw`(?:an? )?(?:active )?(?:u\.?s\.? )?(?:government |federal |dod )?(?:security|secret|top secret|ts\/sci)(?: security)? clearance`;
const CITIZEN = new RegExp(String.raw`(?:must|required to) be (?:a )?(?:u\.?s\.? citizen|united states citizen)|us citizenship (?:is )?required|u\.s\. citizenship (?:is )?required|requires? (?:an? )?(?:active )?(?:secret|top secret|ts\/sci)|active (?:secret|top secret|ts\/sci) (?:security )?clearance|security clearance (?:is )?required|(?:must|required to) be (?:a )?u\.?s\.? person|` +
  String.raw`(?:must|required to) (?:be|hold) (?:a )?(?:u\.?s\.? )?(?:lawful )?(?:permanent resident|green card)|(?:u\.?s\.? citizens?|green card holders?|(?:lawful )?permanent residents?)(?:,? (?:and|or) (?:u\.?s\.? )?(?:citizens?|green card holders?|(?:lawful )?permanent residents?))* only|` +
  String.raw`(?:ability|able|eligib\w*) (?:to|for) (?:obtain|get|receive|hold)(?: and maintain)? ` + CLEAR, "i");
// the same sentences as pipeline/sponsor.py (cases in pipeline/test_sponsor_cases.json, tested on both sides)
const NEEDS_SPONSOR = /requir\w*\s+(?:\w+\s+){0,3}?sponsorship/gi;
const REFUSAL = /\bnot\b|n't|\bunable\b|\bineligible\b|\bcannot\b|\bno\b/i;
const OPT_WORD = /\b(?:STEM[- ])?OPT\b(?![- ]?(?:in|out)\b)|\bCPT\b|\bF-?1\b(?= (?:visa|student|status|holder))/g;
const OPT_YES = /welcome|encourage|eligible|accept|consider|open to|can apply|may apply|support|sponsor/i;

const OR_AUTHORIZED = /\bor\b[^.]{0,80}?(?:authori[sz]ed to work|eligible to work|work authori[sz]ation|employment authori[sz]ation|right to work|work permit)/i;
const VISA_WORD = /visa|h-?1b|immigra|green card|work authori[sz]ation|employment authori[sz]ation|sponsorship/i;

export function normName(name: string) {
  let n = (name || "").toLowerCase().replace(/&/g, " and ");
  n = n.replace(/\bd\/?b\/?a\b.*$/, "").replace(/[^a-z0-9 ]+/g, " ").replace(SUFFIX, " ");
  return n.replace(/\s+/g, " ").trim();
}

function sentence(text: string, start: number, end: number) {
  const a = Math.max(...[". ", "\n", "•", "("].map((c) => text.lastIndexOf(c, start))) + 1;
  const ends = [". ", "\n", "•", ")"].map((c) => text.indexOf(c, end)).filter((i) => i > 0);
  const b = ends.length ? Math.min(...ends) : end + 120;
  return text.slice(a, b + 1).replace(/^[\s\-•()]+|[\s\-•()]+$/g, "").slice(0, 300);
}

export function jdSignals(text: string) {
  text = text || "";
  const out = { citizens_only: false, stance: "not_mentioned", quote: null as string | null, opt: false, opt_quote: null as string | null };
  const at = (m: RegExpExecArray) => sentence(text, m.index, m.index + m[0].length);
  // "must be a U.S. citizen, permanent resident, or otherwise authorized to work" is open to visa holders too
  let m: RegExpExecArray | null = ([...text.matchAll(new RegExp(CITIZEN.source, "gi"))] as RegExpExecArray[]).find((x) => !OR_AUTHORIZED.test(at(x))) ?? null;
  if (m) { out.citizens_only = true; out.quote = at(m); }
  const refused = [...text.matchAll(NEEDS_SPONSOR)].find((x) => REFUSAL.test(at(x as RegExpExecArray))) as RegExpExecArray | undefined;
  m = NO_SPONSOR.exec(text) ?? refused ?? null;
  if (m) { out.stance = "will_not_sponsor"; out.quote ??= at(m); }
  else {
    m = YES_SPONSOR.exec(text);
    if (m) {
      const s = at(m);
      // "You will sponsor cross-team initiatives" is not about visas: the sentence must say what is sponsored
      if (VISA_WORD.test(s) && !/\bnot\b|n't|unable|\bno\b|\bnor\b/i.test(s)) { out.stance = "sponsors"; out.quote ??= s; }
    }
  }
  for (const x of text.matchAll(OPT_WORD)) {
    const s = at(x as RegExpExecArray);
    if (OPT_YES.test(s) && !REFUSAL.test(s)) { out.opt = true; out.opt_quote = s; break; }
  }
  return out;
}

type Emp = { employer_id: string; display_name: string; lca_by_year: SponsorDetail["lca_by_year"]; lca_recent: number; last_lca_year: number | null;
  approvals_by_year: SponsorDetail["approvals_by_year"]; sources: SponsorDetail["sources"]; method: string };

/** The employer behind a company name: a known alias, the same normalized name, or a close spelling. */
export async function findEmployer(company: string): Promise<Emp | null> {
  const n = normName(company);
  if (!n) return null;
  const cols = "e.employer_id, e.display_name, e.lca_by_year, e.lca_recent, e.last_lca_year, e.approvals_by_year, e.sources";
  return (await one<Emp>(`select ${cols}, 'alias' as method from employer_aliases a join employers e on e.employer_id = a.employer_id where a.alias = $1`, [n]))
    ?? (await one<Emp>(`select ${cols}, 'exact' as method from employers e where e.employer_id = $1`, [n]))
    ?? (await one<Emp>(`select ${cols}, 'similar' as method from employers e where similarity(e.display_name, $1) > 0.6 order by similarity(e.display_name, $1) desc limit 1`, [company]));
}

/** H-1B approvals in the two latest fiscal years of the whole data set (pipeline/sponsor.py RECENT_YEARS: "the
 *  latest two fiscal years present in each source"), not the employer's own two latest years: a company whose last
 *  approvals were years ago has none recent. */
export function recentApprovalsOf(approvals: Record<string, { initial_approval?: number; continuing_approval?: number }> | null | undefined, latestYear: number | null) {
  if (!approvals || !latestYear) return 0;
  let n = 0;
  for (const y of [latestYear, latestYear - 1]) {
    const r = approvals[String(y)];
    if (r) n += (r.initial_approval ?? 0) + (r.continuing_approval ?? 0);
  }
  return n;
}

let latestApprovalYear: number | null = null;
/** The latest fiscal year in the USCIS approvals of all employers. Kept once found; an empty table (no import yet)
 *  is asked again next time, so a paste before the first import does not leave every later one at "older". */
async function latestYearOfData() {
  latestApprovalYear ??= (await one<{ y: number | null }>(
    "select max(k::int) as y from employers, jsonb_object_keys(approvals_by_year) k where k ~ '^[0-9]{4}$'"))?.y ?? null;
  return latestApprovalYear;
}

export async function sponsorFor(company: string, jdText: string): Promise<{ status: string; detail: SponsorDetail }> {
  const sig = jdSignals(jdText);
  const e = await findEmployer(company);
  const detail: SponsorDetail = { jd_quote: sig.quote, jd_read_by: "rules", match: e?.method ?? "none" };
  if (sig.opt) Object.assign(detail, { opt: true, opt_quote: sig.opt_quote });
  let recentApprovals = 0, lastYear: number | null = e?.last_lca_year ?? null;
  if (e) {
    const years = Object.keys(e.approvals_by_year ?? {}).map(Number).sort((a, b) => b - a);
    recentApprovals = recentApprovalsOf(e.approvals_by_year, await latestYearOfData());
    lastYear = Math.max(lastYear ?? 0, years[0] ?? 0) || null;
    Object.assign(detail, { employer: e.display_name, approvals_by_year: e.approvals_by_year, lca_by_year: e.lca_by_year, last_year: lastYear,
      sources: e.sources, recent_approvals: recentApprovals, recent_lca: e.lca_recent });
  }
  if (sig.citizens_only) return { status: "citizens_only", detail };
  if (sig.stance === "will_not_sponsor") return { status: "jd_no", detail };
  if (sig.stance === "sponsors") return { status: "jd_yes", detail };
  if (e) {
    const n = Math.max(recentApprovals, e.lca_recent ?? 0);
    if (n >= STRONG) return { status: "history_strong", detail };
    if (n > 0) return { status: "history_some", detail };
    if (lastYear) return { status: "history_old", detail };
  }
  return { status: "no_record", detail };
}
