// One job's application form, read from the hiring system's own public endpoints (nothing is sent but reads), and
// what to put in each question. Every job in the database is on Greenhouse, Ashby or Lever (12/10: 46%, 29%, 25%).
// The browser extension fills the form from this list; the apply page shows it as the copy-by-question fallback.
// Ported from the personal pipeline (apply/form_fields.py). No imports but types, so a plain Node test can load it.
import { outbound } from "./guard/outbound.ts";
import type { Profile } from "./types";

export type Ats = "greenhouse" | "ashby" | "lever";
export type QType = "text" | "textarea" | "select" | "multi" | "file" | "checkbox" | "location" | "date" | "number" | "education";
/** resume: upload the tailored PDF here. profile: answered from the profile by fixed rules. ai: answered by the model
 *  from the user's facts. user: the user decides (voluntary self-identification, or nothing settles it). consent: an
 *  agreement the user must tick himself. skip: left alone (an optional alternative such as "paste your resume"). */
export type QKind = "resume" | "profile" | "ai" | "user" | "consent" | "skip";
export type Question = {
  id: string; label: string; type: QType; required: boolean; options: string[]; section: string; description: string;
  kind: QKind; value: string; source: string;
  /** hint: why the question is the user's, or what a pre-filled answer rests on. draft: a written answer that failed
   *  the fact check, shown for the user to correct and never filled in. fact_ids: what a written answer cites. */
  hint?: Hint; draft?: string; fact_ids?: number[];
};
export type Form = { ats: Ats; board: string; job_id: string; apply_url: string; questions: Question[]; read_at: string };

const UA = { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36" };

export function parseJobKey(key: string): { ats: Ats; board: string; id: string } | null {
  const m = /^(greenhouse|ashby|lever):([^:]+):(.+)$/.exec(key);
  return m ? { ats: m[1] as Ats, board: m[2], id: m[3] } : null;
}

/** The page that holds the form itself (not the description page). */
export function applyUrl(ats: Ats, board: string, id: string) {
  // Greenhouse's job page often redirects to the company's own careers site with the form in a frame; the form page
  // itself does not
  if (ats === "greenhouse") return `https://job-boards.greenhouse.io/embed/job_app?for=${board}&token=${id}`;
  if (ats === "ashby") return `https://jobs.ashbyhq.com/${board}/${id}/application`;
  return `https://jobs.lever.co/${board}/${id}/apply`;
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
const unescape = (s: string) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) =>
  e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m);
export const stripHtml = (s: unknown) =>
  unescape(String(s ?? "").replace(/<(br|\/p|\/li|\/h\d)\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " "))
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");

type Raw = Omit<Question, "kind" | "value" | "source" | "hint" | "draft" | "fact_ids">;
/** A stored question as the form gave it, without what an earlier run of the rules put on it. */
export const rawOf = (x: Question): Raw => ({ id: x.id, label: x.label, type: x.type, required: x.required, options: x.options, section: x.section, description: x.description });
const raw = (label: string, type: QType, required: unknown, options: string[] = [], section = "", description = "", id = ""): Raw =>
  ({ label: label.trim(), type, required: !!required, options, section, description, id });

async function get(url: string, init?: RequestInit) {
  // redirect "error": only the three hiring systems' own hosts are ever asked; an answer that points elsewhere is not followed (L5)
  const r = await outbound("ats-form", url, { ...init, headers: { ...UA, ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(10000), cache: "no-store", redirect: "error" });
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r;
}

const GH_TYPE: Record<string, QType> = { input_text: "text", textarea: "textarea", input_file: "file", multi_value_single_select: "select",
  multi_value_multi_select: "multi", input_hidden: "text" };

async function readGreenhouse(board: string, id: string): Promise<Raw[]> {
  const d = await (await get(`https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${id}?questions=true`)).json();
  const out: Raw[] = [];
  const add = (q: { label?: string; required?: boolean; description?: string; fields?: { name: string; type: string; values?: { label: string }[] }[] }, section: string) => {
    const fields = q.fields ?? [];
    const f = fields.find((x) => x.type === "input_file") ?? fields[0];
    if (!f) return;
    // a file question also offers "enter manually" (resume_text): the file is the one we use
    out.push(raw(q.label ?? f.name, f.name === "location" ? "location" : GH_TYPE[f.type] ?? "text", q.required, (f.values ?? []).map((v) => v.label), section, stripHtml(q.description), f.name));
  };
  for (const q of d.questions ?? []) add(q, "");
  for (const q of d.location_questions ?? []) add(q, "Location");
  for (const c of d.compliance ?? []) for (const q of c.questions ?? []) add(q, "EEO");
  if (d.education === "education_required" || d.education === "education_optional") {
    const req = d.education === "education_required";
    out.push(raw("School", "education", req, [], "Education", "", "school--0"), raw("Degree", "education", req, [], "Education", "", "degree--0"),
      raw("Discipline", "education", false, [], "Education", "", "discipline--0"));
  }
  for (const q of d.demographic_questions?.questions ?? [])
    out.push(raw(q.label ?? "", q.type === "multi_value_multi_select" ? "multi" : "select", q.required, (q.answer_options ?? []).map((o: { label: string }) => o.label), "Demographic", "", String(q.id ?? "")));
  for (const dc of d.data_compliance ?? [])
    for (const k of ["requires_consent", "requires_processing_consent", "requires_retention_consent"])
      if (dc[k]) out.push(raw(`${String(dc.type ?? "").toUpperCase()} ${k.replace(/^requires_|_/g, " ").trim()}`, "checkbox", true, [], "Consent", "", k));
  return out;
}

const ASHBY_QUERY = `query ApiJobPosting($organizationHostedJobsPageName: String!, $jobPostingId: String!) {
  jobPosting(organizationHostedJobsPageName: $organizationHostedJobsPageName, jobPostingId: $jobPostingId) {
    id applicationForm { ...F } surveyForms { ...F } } }
fragment F on FormRender { id sections { title descriptionHtml fieldEntries { ... on FormFieldEntry { id field isRequired descriptionHtml isHidden } } } }`;
const ASHBY_TYPE: Record<string, QType> = { String: "text", Email: "text", Phone: "text", SocialLink: "text", LongText: "textarea", File: "file",
  Boolean: "select", ValueSelect: "select", MultiValueSelect: "multi", Location: "location", Date: "date", Number: "number", Score: "select" };

async function readAshby(board: string, id: string): Promise<Raw[]> {
  const r = await get("https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobPosting", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ operationName: "ApiJobPosting", query: ASHBY_QUERY, variables: { organizationHostedJobsPageName: board, jobPostingId: id } }),
  });
  const jp = (await r.json())?.data?.jobPosting;
  if (!jp) throw new Error("Ashby returned no posting");
  const out: Raw[] = [];
  const forms = [{ kind: "form", f: jp.applicationForm }, ...(jp.surveyForms ?? []).map((f: unknown) => ({ kind: "survey", f }))];
  for (const { kind, f } of forms)
    for (const sec of f?.sections ?? []) {
      const stitle = (sec.title ?? "").trim() || (kind === "survey" ? "EEO" : "");
      for (const fe of sec.fieldEntries ?? []) {
        const fld = fe.field ?? {};
        if (fe.isHidden || fld.isDeactivated) continue;
        let opts: string[] = (fld.selectableValues ?? []).map((o: { label: string }) => o.label);
        if (fld.type === "Boolean" && !opts.length) opts = ["Yes", "No"];
        const desc = stripHtml(fe.descriptionHtml);
        out.push(raw((fld.title ?? "").trim() || desc.split("\n")[0].slice(0, 160), ASHBY_TYPE[fld.type] ?? "text", fe.isRequired, opts,
          kind === "survey" ? "EEO" : stitle, desc, fld.path ?? ""));
      }
    }
  return out;
}

async function readLever(board: string, id: string): Promise<Raw[]> {
  const page = await (await get(`https://jobs.lever.co/${board}/${id}/apply`, { headers: { Accept: "text/html" } })).text();
  const at = page.indexOf('id="application-form"');
  if (at < 0) throw new Error("Lever page has no application form");
  const form = page.slice(at);
  const out: Raw[] = [];
  for (const li of form.matchAll(/<li class="application-question[^"]*">([\s\S]*?)<\/li>/g)) {
    const names = [...li[1].matchAll(/name="([^"]+)"/g)].map((m) => m[1]);
    if (!names.length || names.some((n) => /^(cards|consent|eeo|surveysResponses)\[/.test(n))) continue;   // read below
    const lab = /class="application-label[^"]*">([\s\S]*?)<\/div>/.exec(li[1]);
    const label = lab ? stripHtml(lab[1]).replace("✱", "").trim() : names[0];
    const req = (lab?.[1] ?? "").includes("✱") || / required/.test(li[1]);
    const type: QType = li[1].includes('type="file"') ? "file" : li[1].includes("<select") ? "select" : li[1].includes("<textarea") ? "textarea"
      : names[0] === "location" ? "location" : "text";
    const opts = [...li[1].matchAll(/<option[^>]*>([^<]+)<\/option>/g)].map((m) => unescape(m[1]).trim()).filter((o) => o && !/^select/i.test(o));
    out.push(raw(label, type, req, opts, "", "", names[0]));
  }
  for (const m of form.matchAll(/<input[^>]*?value="([^"]*)"[^>]*?name="cards\[([\w-]+)\]\[baseTemplate\]"/g)) {
    let card: { text?: string; fields?: { text?: string; type?: string; required?: boolean; description?: string; options?: { text: string }[] }[] };
    try { card = JSON.parse(unescape(m[1])); } catch { continue; }
    (card.fields ?? []).forEach((fd, i) => {
      const t = fd.type ?? "";
      const type: QType = t === "textarea" ? "textarea" : t === "multiple-select" ? "multi" : /multiple-choice|dropdown|yes-no/.test(t) ? "select" : t === "file" ? "file" : "text";
      out.push(raw(fd.text ?? "", type, fd.required, (fd.options ?? []).map((o) => o.text), (card.text ?? "").slice(0, 120), stripHtml(fd.description), `cards[${m[2]}][field${i}]`));
    });
  }
  const EEO: Record<string, string> = { "eeo[gender]": "Gender", "eeo[race]": "Race", "eeo[veteran]": "Veteran status", "eeo[disability]": "Disability status" };
  for (const m of form.matchAll(/<select[^>]*name="(eeo\[\w+\])"[^>]*>([\s\S]*?)<\/select>/g)) {
    const opts = [...m[2].matchAll(/<option[^>]*>([^<]+)<\/option>/g)].map((o) => unescape(o[1]).trim()).filter((o) => o && !/^select/i.test(o));
    out.push(raw(EEO[m[1]] ?? m[1], "select", false, opts, "EEO", "", m[1]));
  }
  for (const m of form.matchAll(/<input[^>]*type="checkbox"[^>]*name="(consent\[[^\]]*\])"[^>]*>([\s\S]{0,1500}?)<\/label>/g))
    out.push(raw(stripHtml(m[2]).slice(0, 200) || m[1], "checkbox", false, [], "Consent", "", m[1]));
  return out;
}

/** Read one job's form; null when the job is not on a system we read. Throws on a failed request. */
export async function readForm(jobKey: string): Promise<Omit<Form, "questions"> & { raw: Raw[] } | null> {
  const k = parseJobKey(jobKey);
  if (!k) return null;
  const rows = k.ats === "greenhouse" ? await readGreenhouse(k.board, k.id) : k.ats === "ashby" ? await readAshby(k.board, k.id) : await readLever(k.board, k.id);
  return { ats: k.ats, board: k.board, job_id: k.id, apply_url: applyUrl(k.ats, k.board, k.id), raw: rows.filter((r, i) => (r.label || r.id) && (!r.id || rows.findIndex((x) => x.id === r.id) === i)), read_at: new Date().toISOString() };
}

// ------------------------------------------------------------------------------------------------ what to answer

/** visa, needsSponsor: the profile's own words about status (labels.ts VISA keys); the legal rules decide from these.
 *  authorized, sponsor: the plain "Yes" / "No" answers lib/tailor.ts derives from them, for the plain questions. */
export type Known = {
  first: string; last: string; full: string; email: string; phone: string; linkedin: string; website: string; github: string; location: string;
  school: string; degree: string; major: string; grad: string; authorized: string; sponsor: string; salary: string; twitter: string;
  visa?: string | null; needsSponsor?: boolean | null; gpa?: string;
};

export function knownOf(p: Profile, extra: { degree: string; grad: string; authorized: string; sponsor: string; salary: string }): Known {
  const h = p.resume_header ?? {};
  const full = (h.name ?? p.display_name ?? "").trim();
  const parts = full.split(/\s+/);
  const site = h.website ?? "";
  return { first: parts[0] ?? "", last: parts.length > 1 ? parts.slice(1).join(" ") : "", full, email: h.email ?? "", phone: h.phone ?? "",
    linkedin: h.linkedin ?? "", website: /github\.com/i.test(site) ? "" : site, github: /github\.com/i.test(site) ? site : "", location: h.location ?? "",
    school: p.school ?? "", major: p.major ?? "", twitter: "", visa: p.visa_status ?? null, needsSponsor: p.needs_sponsor ?? null, gpa: "", ...extra };
}

/** A posted pay range as the job table carries it (and as app/add/pay.ts reads it from a pasted posting). */
export type Pay = { min: number | null; max: number | null; period: string | null; currency: string | null };
type Edu = { school: string; degree: string; major: string; grad: string; gpa: string };
/** What the rules may use besides the profile. Everything is optional: a caller that passes nothing (lib/tailor.ts)
 *  gets the careful answer everywhere (no salary, no choice among visa options).
 *  country: "US", another country's name, or "" when unknown. years: years of work the facts show. */
export type Ctx = { company?: string; country?: string; pay?: Pay | null; expMin?: number | null; years?: number | null; edu?: Partial<Edu> };
/** Why a question was left to the user, or what a pre-filled answer rests on; components/FormQuestions.tsx turns the
 *  code into a sentence in the user's language. */
export type Hint = { code: string; data?: string; zh?: string; en?: string };

// ---- education and years of work, from the facts (QA P1-5: the profile's own fields are often empty)

type FactLike = { kind: string; content: { statement?: string | null; org?: string | null; role?: string | null; start?: string | null; end?: string | null; numbers?: string[]; quote?: string | null } };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ym = (d: string | null | undefined) => {
  const m = /^(\d{4})(?:-(\d{1,2}))?/.exec(d ?? "");
  return m ? { y: Number(m[1]), m: m[2] ? Number(m[2]) : null } : null;
};
// the same words lib/labels.ts DEGREE prints, so a form's list of degrees is matched the same way
const DEGREES: [RegExp, string][] = [
  [/ph\.?\s?d|doctor|博士/i, "PhD"],
  [/\bm\.?\s?s\.?c?\b|\bm\.?a\b|master|\bmba\b|\bm\.?eng\b|\bmfa\b|\bmph\b|\bllm\b|硕士|研究生/i, "Master's"],
  [/\bb\.?\s?s\.?c?\b|\bb\.?a\b|bachelor|\bb\.?eng\b|\bbba\b|本科|学士/i, "Bachelor's"],
  [/associate|副学士|大专/i, "Associate"],
];

/** School, degree, major, GPA and graduation month from the most recent education fact; "" for what it does not say. */
export function eduOf(facts: FactLike[]): Edu {
  const edus = facts.filter((f) => f.kind === "education" && (f.content.org || f.content.role));
  const end = (f: FactLike) => (/present|now|至今/i.test(f.content.end ?? "") ? 999912 : (ym(f.content.end)?.y ?? 0) * 100 + (ym(f.content.end)?.m ?? 0));
  const top = [...edus].sort((a, b) => end(b) - end(a))[0];
  if (!top) return { school: "", degree: "", major: "", grad: "", gpa: "" };
  const role = (top.content.role ?? "").trim();
  const degree = DEGREES.find(([re]) => re.test(role))?.[1] ?? "";
  const major = (/\b(?:in|of)\s+(.+)$/i.exec(role)?.[1] ?? "").replace(/[.,;]+$/, "").trim();
  const e = ym(top.content.end);
  const grad = e ? (e.m ? `${MONTHS[e.m - 1]} ${e.y}` : `${e.y}`) : "";
  // the GPA only as the user wrote it, and only from this school's own fact
  const said = [top.content.statement, top.content.quote, ...(top.content.numbers ?? [])].filter(Boolean).join(" ");
  const g = /(?:gpa|grade point average|绩点)[^0-9]{0,12}([0-4]\.\d{1,2})(\s*\/\s*[45](?:\.0+)?)?/i.exec(said);
  return { school: (top.content.org ?? "").trim(), degree, major, grad, gpa: g ? g[1] + (g[2] ?? "").replace(/\s+/g, "") : "" };
}

/** Years of paid or unpaid work the facts show (kind "experience" with dates), overlapping months counted once. */
export function yearsOf(facts: FactLike[], today = new Date()): number {
  const now = today.getFullYear() * 12 + today.getMonth();
  const spans = facts.filter((f) => f.kind === "experience").map((f) => {
    const s = ym(f.content.start), e = ym(f.content.end);
    if (!s) return null;
    const from = s.y * 12 + (s.m ?? 1) - 1;
    const to = e ? e.y * 12 + (e.m ?? 12) - 1 : /present|now|至今/i.test(f.content.end ?? "") ? now : from;
    return [from, Math.max(from, Math.min(to, now))] as [number, number];
  }).filter((x): x is [number, number] => !!x).sort((a, b) => a[0] - b[0]);
  let months = 0, upTo = -1;
  for (const [a, b] of spans) {
    const from = Math.max(a, upTo + 1);
    if (b >= from) { months += b - from + 1; upTo = b; }
  }
  return Math.round((months / 12) * 10) / 10;
}

// ---- salary (QA P0-4, P1-9): a number is an answer only with its unit and currency known

const money = (n: number, cur: string) => (cur === "USD" ? `$${n.toLocaleString("en-US")}` : `${cur} ${n.toLocaleString("en-US")}`);
const PER: Record<string, string> = { year: "per year", hour: "per hour", month: "per month", week: "per week" };
/** The posted range in words, for the note beside the question: "$130,000–$155,000 per year". */
export function payText(p: Pay | null | undefined) {
  if (!p || (!p.min && !p.max)) return "";
  const ends = [...new Set([p.min, p.max].filter((n): n is number => !!n))];
  return ends.map((n) => (p.currency ? money(n, p.currency) : n.toLocaleString("en-US"))).join("–") + (PER[p.period ?? ""] ? ` ${PER[p.period ?? ""]}` : "");
}

/** The desired salary to type, or why none is offered. Offered only when the posting gives a range with its period
 *  (year or hour) and currency, the question does not ask for the other period, and the posting does not ask for
 *  more years of work than the facts show (then the first quartile would be a guess about fit: the user decides,
 *  with the range in front of them). The number is the first quartile of the range, rounded, in the posting's unit. */
export function salaryFor(label: string, type: QType, c: Ctx): { value: string; hint: Hint } {
  const p = c.pay;
  const data = payText(p);
  if (!p || (!p.min && !p.max)) return { value: "", hint: { code: "salary_none" } };
  if ((p.period !== "year" && p.period !== "hour") || !p.currency) return { value: "", hint: { code: "salary_unit", data } };
  const asks = /\bhour(ly)?\b/i.test(label) ? "hour" : /annual|per year|yearly|\bbase salary\b|per annum/i.test(label) ? "year" : null;
  if (asks && asks !== p.period) return { value: "", hint: { code: "salary_period", data } };
  if (c.expMin != null && c.years != null && c.expMin > c.years) return { value: "", hint: { code: "salary_fit", data: `${data}|${c.expMin}|${c.years}` } };
  const lo = p.min ?? p.max!, hi = p.max ?? p.min!;
  // a yearly figure under 1,000 or an hourly one over 1,000 was read wrong somewhere: not an answer
  if (p.period === "year" ? hi < 1000 : hi > 1000) return { value: "", hint: { code: "salary_unit", data } };
  const step = p.period === "hour" ? 1 : 1000;
  const n = Math.round((lo + (hi - lo) / 4) / step) * step;
  // a number box takes digits only, and the form's own label then carries the unit: only a yearly figure is safe there
  if (type === "number" && (p.period !== "year" || p.currency !== "USD")) return { value: "", hint: { code: "salary_period", data } };
  const value = p.period === "year" && p.currency === "USD" ? `${n}` : p.period === "year" ? `${p.currency} ${n}` : `${money(n, p.currency)} per hour`;
  return { value, hint: { code: "salary", data } };
}

// ---- the fixed rules

const EEO = /\b(gender|sex|race|racial|ethnic|hispanic|latin[oax]|veteran|disabilit|sexual orientation|transgender|pronoun|lgbt)/i;
const CONSENT = /consent|\bi agree\b|\bi confirm\b|\bi understand\b|acknowledg|privacy (policy|notice)|terms (and|&) conditions|\bcertif(y|ication)\b|\battest\b|gdpr|record(ing|ed)? (of )?(the |your )?interview|note-?taking/i;
// A statement the applicant makes or signs ("I hereby authorize ... to investigate my references"): the user's to
// read and decide whatever kind of field the form uses for it. The older test above missed this one twice over: it
// has no word for "authorize", and it steps aside for any label with "authori" in it (meant for work authorization).
const STATEMENT = /\bi,? ?(hereby |also |further )?(authori[sz]e|certify|agree|acknowledge|consent|confirm|understand|attest|declare|affirm|accept|give (my )?(consent|permission))\b|\bhereby\b|\bby (submitting|checking|clicking|signing|typing|selecting|applying)\b|\b(electronic |e-?)signature\b|^signature\b/i;
// Never from the profile, never from the model: something secret, or an account's credentials (QA: "Please share
// your portfolio password" got the portfolio's address).
const SECRET = /pass-?(word|code|phrase)|\bpasskey\b|\blog-?in\b|social security|\bssn\b/i;
// Things about the user's past and private life that no profile field or fact holds: the user answers.
const HEARD = /how did you (first )?(hear|find|learn|come across|discover)|where did you (first )?(hear|find|learn|see)|how (have )?you heard|hear about (us|this)|source of (your )?(application|referral)|referral source/i;
const HISTORY = [
  /\b(government|federal|public (official|office|sector)|civil serv|military|armed forces|politically exposed)/i,
  /\b(relative|family member|spouse|domestic partner|personal relationship|related to (a|an|any|someone))|conflicts? of interest|\bknow (anyone|someone|anybody)\b/i,
  /non-?compete|non-?solicit|non-?disclosure|restrictive covenant|employment agreements?|post-employment (restriction|obligation)|contractual (obligation|restriction)|(agreement|obligation)s? (that|which) (would|could|may|might) (restrict|prevent|limit|prohibit)/i,
  /\b(convict|felony|misdemeanou?r|criminal|arrest|background (check|screen|investigation)|drug (test|screen))|\b(terminated|discharged|dismissed|fired|asked to resign|disciplinary|disciplined)/i,
  /\brefer(red|ral|rer)\b|employee referral/i,
  /date of birth|birth ?date|birthday|marital|religio|national origin|nationality|country of (birth|citizenship|origin)|\bcaste\b|first[- ]generation|\byour age\b|how old/i,
];
const BEFORE = /\b(previous(ly)?|prior|former(ly)?|ever|before|current(ly)?|in the past|already)\b/i;
const WORKED = /\b(employ|work(ed|ing)?\b|appl(ied|y|ication)|interview|contract(ed|or)?\b|intern(ed|ship)?\b)/i;
const HERE = /\b(here|us|this company|our company|the company|this organi[sz]ation|our organi[sz]ation|we|our (affiliates|subsidiaries))\b/i;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Where the user lives, when a form asks for the country: settled only by a resume header whose city is in a US
// state ("Boston, MA") or that names the United States. Anything else is not certain and stays open.
const LIVES_IN = /^country$|\bcountry\b[^?]*\b(resid\w*|located|live|living|based)\b|\b(resid\w*|located|live|living|based)\b[^?]*\bcountry\b/i;
const STATES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));
const inUS = (location: string) => STATES.has(/,\s*([A-Z]{2})\.?\s*(\d{5})?$/.exec(location.trim())?.[1] ?? "") || /united states|\bU\.?S\.?A?\.?$/.test(location.trim());
const US_OPTION = /^(the )?(united states( of america)?|u\.?s\.?a?\.?)$/i;

function isHistory(label: string, company: string) {
  if (HISTORY.some((re) => re.test(label))) return true;
  const co = company.trim().length > 1 && new RegExp(`\\b${esc(company.trim())}`, "i").test(label);
  return BEFORE.test(label) && WORKED.test(label) && (HERE.test(label) || co);
}

const RULES: [RegExp, keyof Known][] = [
  [/^preferred (first )?name/i, "first"],
  [/^first[ _]?name$|^first$|legal first|given name/i, "first"],
  [/^last[ _]?name$|^last$|legal last|family name|surname/i, "last"],
  [/^(full |legal )?name$|^your name$|_systemfield_name/i, "full"],
  [/e-?mail/i, "email"],
  [/phone|mobile number/i, "phone"],
  [/linkedin/i, "linkedin"],
  [/github/i, "github"],
  [/twitter|\bx profile\b|x\.com/i, "twitter"],
  [/website|portfolio|personal (site|url)|urls\[(portfolio|other)\]/i, "website"],
  [/^(current )?(location|city)\b|where are you (currently )?(located|based)|_systemfield_location|^location$/i, "location"],
  [/^school$|^(school|university|college)( name)?$|institution/i, "school"],
  [/^degree$|highest (level of )?(education|degree)|degree (type|level)/i, "degree"],
  [/^discipline$|^major$|field of study|area of study/i, "major"],
  [/graduat(e|ion) (date|year)|when (do|will) you graduate|expected graduation/i, "grad"],
  [/\bgpa\b|grade point average/i, "gpa"],
  [/salary|compensation expectation|expected (pay|compensation)|desired (pay|compensation)|pay expectation/i, "salary"],
];

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
/** Every option that says v, best kind of match first: the same words, then v followed by more ("Yes, I will"),
 *  then v somewhere inside. */
function optionsFor(options: string[], v: string): string[] {
  const w = norm(v);
  if (!options.length || !w) return [];
  const same = options.filter((o) => norm(o) === w);
  if (same.length) return [same[0]];
  const starts = options.filter((o) => /^[,. \-:;(]/.test(norm(o).slice(w.length)) && norm(o).startsWith(w));
  if (starts.length) return starts;
  return w.length > 3 ? options.filter((o) => norm(o).includes(w)) : [];
}

/** The option of a select that says the same as v (Yes / No, a school name ...), or "" when none does, and "" too
 *  when several do: "Yes" must not become the first of "Yes, Netherlands ... Visa" and "Yes, F-1 Visa OPT (USA)". */
export function pickOption(options: string[], v: string) {
  const found = optionsFor(options, v);
  return found.length === 1 ? found[0] : "";
}

// Work authorization and visa sponsorship are legal statements the user makes to an employer. Only the fixed rules
// may answer them, from what the user said in their profile, and only where the profile makes the answer certain;
// otherwise the user answers. The model never does (M3).
const LEGAL = /sponsor|\bvisas?\b|authori[sz]|(eligible|legally|right|permitted|allowed) to work|work (permit|status|eligib)|citizen|immigration|\bh-?1b\b|\bopt\b(?![ -](in|out)\b)|\bcpt\b|green card|permanent resident|employment eligibility|security clearance|export control|\bitar\b|u\.?s\.? person/i;
const FREE = new Set(["citizen", "green_card"]);                                  // may work for anyone, with no end date
const TEMP = new Set(["f1_student", "f1_opt", "f1_stem_opt", "h1b", "h4_ead"]);   // may work, with limits and an end date
const WORK_AUTH = /authori[sz]ed to work|authori[sz]ation to work|permission to work|eligible to work|legally (able|permitted|allowed|entitled|eligible) to work|right to work|work authori[sz]ation|(permitted|allowed|able) to work (lawfully|legally)|lawfully work/i;
const NO_SPONSOR = /without (the need for |requiring |needing |any |employer |visa |company |current or future |future |our |need of |a need for )*sponsorship|not (now or in the future )?(require|need) (visa |employer |any )?sponsorship/i;
// "authorized" that asks for more than permission to work today
const NO_LIMITS = /without (any )?(restriction|limitation|time limit)|time limit|unrestricted|\bpermanent(ly)?\b|indefinite(ly)?|on an? (unrestricted|permanent|indefinite|full-time permanent) basis|\bno (restriction|limitation|time limit)/i;
const ANY_EMPLOYER = /\bany (u\.?s\.? )?employer\b/i;
const CLEARED = /security clearance|\bclearance\b|export control|export (administration|licen[sc])|\bitar\b|\bear\b|u\.?s\.? person|deemed export/i;
const US = /\bU\.?S\.?A?\b|\bU\.S\.|[Uu]nited [Ss]tates|[Aa]merica/;   // capitals only: "us" is also a word
const ELSEWHERE = /\b(canada|canadian|united kingdom|u\.?k\.?|britain|europe(an)?|\beu\b|germany|netherlands|dutch|ireland|france|spain|sweden|poland|portugal|switzerland|india|australia|new zealand|singapore|japan|china|hong kong|korea|israel|mexico|brazil|argentina|colombia|uae|dubai|philippines)\b/i;
const THAT_COUNTRY = /\b(the|this|your) (country|location|region)\b|country (in which|where|you|of)|location (in which|where|you are applying|of this|for which)|where (this|the) (role|job|position)/i;
/** The country a job's location names: "US", another country's name as written, or "" when it names none we know. */
export function countryIn(text: string | null | undefined) {
  const s = text ?? "";
  if (US.test(s)) return "US";
  return ELSEWHERE.exec(s)?.[0] ?? "";
}
// what an option must say to be this status's own, when a question lists visas by name
const VISA_WORDS: Record<string, RegExp> = {
  f1_student: /\bf-?1\b|\bopt\b|\bcpt\b|student visa/i, f1_opt: /\bf-?1\b|\bopt\b/i, f1_stem_opt: /\bf-?1\b|\bopt\b/i,
  h1b: /\bh-?1b\b/i, h4_ead: /\bh-?4\b|\bead\b/i, green_card: /permanent resident|green card/i, citizen: /citizen/i,
};

type Legal = { v: string; hint?: string } | null;
/** The answer to a legal question, v "" for "the user answers"; null when the question is not one of these. */
function legalAnswer(label: string, id: string, k: Known, c: Ctx): Legal {
  const text = `${label} ${id}`;
  if (!LEGAL.test(text) && !CLEARED.test(label)) return null;
  const status = k.visa ?? "";
  // clearances and export rules turn on things no profile field holds (and "U.S. person" is not a visa status)
  if (CLEARED.test(label)) return { v: "", hint: "legal" };
  // the profile speaks about the United States only
  const abroad = !!c.country && c.country !== "US";
  if (abroad || (ELSEWHERE.test(label) && !US.test(label)) || (THAT_COUNTRY.test(label) && c.country !== "US")) return { v: "", hint: "elsewhere" };
  const plain = /^(are|do|will|would|is|can|have) /i.test(label.trim()) && !/\b(not|non-?|unless|if you|if not|other than|except)\b/i.test(label);
  if (/citizen/i.test(label) && !/sponsor/i.test(label)) {
    if (!plain || !status || status === "other") return { v: "" };
    const orResident = /permanent resident|green card|lawful(ly)? (permanent|admitted)|\bnational\b|refugee|asyl/i.test(label);
    if (orResident) return { v: FREE.has(status) ? "Yes" : /refugee|asyl|\bnational\b/i.test(label) ? "" : TEMP.has(status) ? "No" : "" };
    return { v: status === "citizen" ? "Yes" : FREE.has(status) || TEMP.has(status) ? "No" : "" };
  }
  if (WORK_AUTH.test(text) && (NO_LIMITS.test(label) || ANY_EMPLOYER.test(label))) {
    if (FREE.has(status)) return { v: plain ? "Yes" : "" };
    // F-1 (CPT, OPT), H-1B and H-4 EAD all end on a date, and all but H-4 EAD tie the work to a field or an employer
    if (TEMP.has(status) && NO_LIMITS.test(label)) return { v: plain ? "No" : "", hint: "limits" };
    if (status === "h1b" || status === "f1_student") return { v: plain ? "No" : "", hint: "limits" };
    return { v: "", hint: "limits" };
  }
  if (NO_SPONSOR.test(label)) {
    if (FREE.has(status)) return { v: "Yes" };
    return { v: k.sponsor === "Yes" ? "No" : k.sponsor === "No" ? "Yes" : "" };
  }
  if (/sponsor/i.test(text)) return { v: k.sponsor };
  if (WORK_AUTH.test(text)) return { v: k.authorized };
  return { v: "" };
}

/** Among several options that all say v ("Yes, ..."), the one that names this user's own status; "" unless exactly one does. */
function ownOption(cands: string[], status: string, country: string) {
  const re = VISA_WORDS[status];
  if (!re) return "";
  let mine = cands.filter((o) => re.test(o) && !(ELSEWHERE.test(o) && !US.test(o)));
  // an option for another country's visa can only be right when it also names the US, or the job is known to be there
  if (country !== "US") mine = mine.filter((o) => US.test(o));
  const stem = mine.filter((o) => /\bstem\b/i.test(o));
  if (stem.length && stem.length < mine.length) mine = status === "f1_stem_opt" ? stem : mine.filter((o) => !stem.includes(o));
  return mine.length === 1 ? mine[0] : "";
}

/** Fixed rules first; what they leave to the model is kind "ai" with an empty value. */
export function classify(rows: Raw[], k0: Known, c: Ctx = {}): Question[] {
  const e = c.edu ?? {};
  // the profile's own fields first; what they leave empty comes from the education facts
  const k: Known = { ...k0, school: k0.school || e.school || "", degree: k0.degree || e.degree || "", major: k0.major || e.major || "",
    grad: k0.grad || e.grad || "", gpa: k0.gpa || e.gpa || "" };
  return rows.map((r) => {
    const key = `${r.label} ${r.id}`;
    const q = (kind: QKind, value = "", source = "", hint?: Hint): Question => ({ ...r, kind, value, source, ...(hint ? { hint } : {}) });
    const mine = (source: string, hint: Hint) => q(r.required ? "user" : "skip", "", source, hint);
    if (r.type === "file") {
      if (/resume|\bcv\b/i.test(key) && !/cover/i.test(key)) return q("resume", "", "pdf");
      return q(r.required ? "user" : "skip");
    }
    if (/^(longitude|latitude)$/.test(r.id)) return q("skip");       // Greenhouse fills these from the location box
    if (SECRET.test(r.label)) return mine("secret", { code: "secret" });
    const said = `${r.label} ${r.description}`;
    if (r.section === "Consent" || STATEMENT.test(r.label) || (r.type === "checkbox" && CONSENT.test(key)) || (CONSENT.test(said) && r.options.length <= 2 && !/sponsor|authori/i.test(r.label)))
      return q("consent");
    if (r.section === "EEO" || r.section === "Demographic") return q("user");
    if (EEO.test(r.label)) return { ...q("user"), section: "EEO" };
    if (/^(resume_text|cover_letter_text)$/.test(r.id) || (/cover letter/i.test(r.label) && !r.required) || (r.id === "comments" && !r.required)) return q("skip");

    const legal = legalAnswer(r.label, r.id, k, c);
    if (legal) {
      const field = /sponsor/i.test(key) ? "sponsor" : "authorized";
      // with nothing certain the question is the user's even when optional: leaving it blank is an answer too
      if (!legal.v) return q("user", "", field, { code: legal.hint ?? "legal" });
      if (!r.options.length) return q("profile", legal.v, field);
      const found = optionsFor(r.options, legal.v);
      const o = found.length === 1 ? found[0] : found.length > 1 ? ownOption(found, k.visa ?? "", c.country ?? "") : "";
      if (!o) return q("user", "", field, { code: found.length > 1 ? "visa_option" : "legal" });
      // picked among several options that fit: the note beside the answer says what it rests on
      return q("profile", o, field, legal.hint ? { code: legal.hint } : found.length > 1 ? { code: "visa_pick" } : undefined);
    }
    if (HEARD.test(r.label)) {
      // the user found the posting on this site, a board that lists jobs: "Job board" or "Other" is true, and a
      // named source ("LinkedIn", "Company careers page", a recruiter) is one the user never gave
      const o = r.options.find((x) => /^(an? )?(online |internet |external )?job (board|site|posting site|search (site|engine))s?\b/i.test(x.trim()))
        ?? r.options.find((x) => /^other\b/i.test(x.trim()));
      return o ? q("profile", o, "heard", { code: "heard" }) : mine("heard", { code: "heard_open" });
    }
    if (isHistory(r.label, c.company ?? "")) return mine("history", { code: "history" });
    // (a yes-or-no question that only mentions a country is not this one)
    if (LIVES_IN.test(r.label) && !/citizen|passport|birth|nationality|authori|sponsor|relocat|^\s*(are|do|does|is|have|has|will|would|can|did)\b/i.test(r.label) && inUS(k.location)) {
      const o = r.options.length ? r.options.find((x) => US_OPTION.test(x.trim())) : "United States";
      if (o) return q("profile", o, "country", { code: "country", data: k.location });
    }

    for (const [re, field] of RULES) {
      if (!re.test(r.label) && !re.test(r.id)) continue;
      if (field === "salary") {
        const s = salaryFor(r.label, r.type, c);
        return s.value ? q("profile", s.value, field, s.hint) : mine(field, s.hint);
      }
      let v = k[field] as string;
      if (!v) return q(r.required ? "user" : "skip", "", field);
      if (r.options.length) {
        const o = pickOption(r.options, v);
        // no option says the same as the profile's answer: the model may map a school or a degree onto the form's list
        if (!o) return q("ai", "", field);
        v = o;
      }
      return q("profile", v, field);
    }
    return q("ai");
  });
}

/** Kept for lib/tailor.ts, which still calls it for a form-answer call of its own: it gets no questions, so that
 *  call is not made. The questions are answered by app/apply/form-pack.ts instead, with fact ids on every written
 *  answer and a check of each (askList, checkDrafts below). */
export function forModel(qs: Question[]): { id: string; question: string; type: QType; required: boolean; options?: string[] }[] {
  void qs;
  return [];
}

/** The questions the model answers, as it reads them. */
export function askList(qs: Question[]) {
  return qs.filter((x) => x.kind === "ai").map((x) => ({ id: x.id, question: x.label + (x.description ? ` (${x.description.slice(0, 300)})` : ""),
    type: x.type, required: x.required, ...(x.options.length ? { options: x.options.slice(0, 60) } : {}) }));
}

/** Put the model's answers in; one that is not an allowed option, or empty, goes to the user. */
export function applyModel(qs: Question[], answers: { id: string; answer: string }[]): Question[] {
  const byId = new Map(answers.map((a) => [a.id, (a.answer ?? "").trim()]));
  return qs.map((x) => {
    if (x.kind !== "ai") return x;
    let v = byId.get(x.id) ?? "";
    if (v && x.options.length && x.type !== "multi") v = pickOption(x.options, v);
    if (v && x.type === "multi") v = v.split(/\s*[;|]\s*/).map((p) => pickOption(x.options, p)).filter(Boolean).join("; ");
    return v ? { ...x, value: v, source: "ai" } : { ...x, kind: x.required ? "user" as const : "skip" as const, value: "" };
  });
}

// ------------------------------------------------------------------------------------------------ written answers
// A written answer is something the user will submit under their name, so it is held to the resume's rule: it cites
// the facts it rests on, and what it says must be in them (QA section 3, "unsupported small claims": "I work daily
// in Adobe Illustrator", "using Seurat, Scanpy and scikit-learn", numbers no fact holds). One that fails is not
// offered as an answer: the question goes to the user, with the draft shown for them to correct.

export type Draft = { id: string; answer: string; fact_ids: number[]; problem?: { zh: string; en: string; ask?: true }; flags?: string[] };
/** The words of a kept answer the user should look over (technical, audience, scope words their facts do not have). */
export function answerFlagsOf(answer: string, factIds: number[], facts: CheckFact[], tools: CheckTools): string[] {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const citedText = factIds.map((id) => byId.get(id)).filter((f): f is CheckFact => !!f).map((f) => factWords(f, tools)).join("\n");
  return tools.flags?.(answer, citedText) ?? [];
}
/** Helpers the check borrows (lib/resume.ts numbersIn, lib/vocab.ts skillsIn), passed in so this file imports
 *  nothing. english: the English rendering of a fact written in Chinese, when lib/resume.ts offers one. */
export type CheckTools = { numbersIn: (s: string) => string[]; skillsIn?: (s: string) => string[]; english?: (f: CheckFact) => string;
  /** leadership verbs and honours the answer claims that the cited text does not (lib/resume.ts answerClaims) */
  claims?: (answer: string, citedText: string) => string[];
  /** what the user may be able to say but has not, "independently" or a result (lib/resume.ts answerAsks): asked */
  asks?: (answer: string, citedText: string) => string[];
  /** words the user looks over, not refused (lib/resume.ts answerFlags) */
  flags?: (answer: string, citedText: string) => string[] };
type CheckFact = FactLike & { id: number };

/** A stray closing mark the model sometimes leaves after the last sentence (QA P2: answers ending in "}" or "»"). */
export function tidyAnswer(s: string) {
  let v = (s ?? "").trim();
  for (const [open, close] of [["{", "}"], ["«", "»"], ["[", "]"]] as const)
    while (v.endsWith(close) && v.split(open).length <= v.split(close).length - 1) v = v.slice(0, -1).trim();
  return v;
}

// words that claim how much or how often; true only if the cited facts say so
const DEGREE_WORDS = /\b(daily|every day|day[- ]to[- ]day|weekly|regularly|routinely|extensive(ly)?|expert(ise)?|proficient|proficiency|fluent(ly)?|advanced|mastery|in[- ]depth|deep (knowledge|experience|expertise)|\d+\+? years?)\b/gi;
// capitalised words that name nothing: sentence openers and everyday words the model writes with a capital
const PLAIN = new Set(("i i'm i've i'd i'll my me we our the a an in on at as it its this that these those and but or so for to of with from by during after before while when where what which who why how " +
  "yes no not also both each one two three first second then there their they he she you your is are was were be been have has had do did does can could would should will may might must if because although since " +
  "through across into over under between within without about above below more most less least very much many some any all other another such only just even still than too " +
  "january february march april june july august september october november december monday tuesday wednesday thursday friday saturday sunday " +
  "us u.s usa united states america american english").split(" "));

// a frequency the answer gives is the user's when the cited facts give it in other words ("weekly" for "each week")
const FREQ = "\\b(daily|weekly|monthly|quarterly|yearly|annually|regularly|routinely)\\b|\\b(every|each|per|a|once a|twice a) (day|week|month|quarter|year)\\b";
const SAID_AS: Record<string, RegExp> = {
  daily: /\bdaily\b|\b(every|each|per|a) day\b/, "every day": /\bdaily\b|\b(every|each|per|a) day\b/,
  weekly: /\bweekly\b|\b(every|each|per|a|once a) week\b/,
  regularly: new RegExp(FREQ), routinely: new RegExp(FREQ),
};
const degreeSaid = (w: string, cited: string) => cited.includes(w) || !!SAID_AS[w]?.test(cited);

function factWords(f: CheckFact, tools: CheckTools) {
  return [f.content.statement, f.content.quote, f.content.org, f.content.role, ...(f.content.numbers ?? []), f.content.start, f.content.end, tools.english?.(f)].filter(Boolean).join(" ");
}

/** What one written answer says that its facts do not, in the resume check's own words; null when it holds.
 *  around: text the answer may also draw names from (the question, the company, the job title, the user's header). */
export function answerProblem(answer: string, factIds: number[], facts: CheckFact[], tools: CheckTools, around = ""): { zh: string; en: string; ask?: true } | null {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const unknown = factIds.filter((id) => !byId.has(id));
  if (unknown.length) return { zh: `引用了不存在的事实 ${unknown.join("、")}`, en: `Cites facts that do not exist: ${unknown.join(", ")}` };
  const cited = factIds.map((id) => byId.get(id)!);
  if (!cited.length) return { zh: "没有对应你说过的任何一条事实", en: "Rests on none of your facts" };
  const citedText = cited.map((f) => factWords(f, tools)).join("\n");
  const known = new Set(tools.numbersIn(citedText));
  const extra = tools.numbersIn(answer).filter((n) => !known.has(n) && !/^(19|20)\d\d$/.test(n));
  if (extra.length) return { zh: `数字 ${extra.join("、")} 在引用的事实里找不到`, en: `Numbers not in the cited facts: ${extra.join(", ")}` };
  const lc = (s: string) => s.toLowerCase();
  const all = lc(facts.map((f) => factWords(f, tools)).join("\n") + "\n" + around);
  // tools and names: anywhere in the user's facts (as the resume's skills line is checked), or in the question itself
  const have = new Set((tools.skillsIn?.(all) ?? []).map(lc));
  const names = new Set<string>((tools.skillsIn?.(answer) ?? []).filter((n) => !have.has(lc(n))));
  const sentences = answer.split(/(?<=[.!?:;])\s+|\n+/);
  for (const s of sentences) {
    const words = s.match(/[A-Za-z][A-Za-z0-9+#'’.&/-]*[A-Za-z0-9+#]|[A-Za-z]/g) ?? [];
    words.forEach((w, i) => {
      const inner = /[a-z][A-Z]|[A-Z]{2}|\d/.test(w);                    // PyTorch, SQL, GPT4: a name wherever it stands
      if (!/^[A-Z]/.test(w) || (i === 0 && !inner)) return;
      if (!PLAIN.has(lc(w).replace(/[’']s$/, ""))) names.add(w.replace(/[’']s$/, ""));
    });
  }
  const missing = [...names].filter((n) => !all.includes(lc(n)));
  if (missing.length) return { zh: `「${missing.join("」「")}」在你的事实里找不到`, en: `Not in your facts: ${missing.join(", ")}` };
  const strong = [...new Set((answer.match(DEGREE_WORDS) ?? []).map(lc))].filter((w) => !degreeSaid(w, lc(citedText)));
  if (strong.length) return { zh: `「${strong.join("」「")}」这样的说法在引用的事实里找不到`, en: `The cited facts do not say: ${strong.join(", ")}` };
  const claims = tools.claims?.(answer, citedText) ?? [];
  if (claims.length) return { zh: `「${claims.join("」「")}」在引用的事实里找不到`, en: `The cited facts do not say: ${claims.join(", ")}` };
  // a skill the user's facts name only in their education (a course), not in what they did: the product owner's ruling
  // is to ask before it is claimed, in an answer as in the skills line
  const outside = lc(facts.filter((f) => f.kind !== "education").map((f) => factWords(f, tools)).join("\n") + "\n" + around);
  const outsideSkills = new Set((tools.skillsIn?.(outside) ?? []).map(lc));
  // a sentence that says it was a course ("I studied Machine Learning", "my Statistics coursework") claims no more
  const COURSE = /\b(course|courses|coursework|class|classes|studied|studying|major|minor|degree|curriculum)\b/i;
  const course = [...new Set(sentences.filter((x) => !COURSE.test(x)).flatMap((x) => tools.skillsIn?.(x) ?? []))]
    .filter((n) => !outsideSkills.has(lc(n)) && have.has(lc(n)));
  if (course.length) return { ask: true, zh: `「${course.join("」「")}」只在你的课程里出现过。要写成你会的技能，先问你确认`,
    en: `${course.join(", ")} appears only in your coursework. Ask before writing it as a skill you have` };
  const asks = tools.asks?.(answer, citedText) ?? [];
  if (asks.length) return { ask: true, zh: `「${asks.join("」「")}」在引用的事实里找不到。可能属实但你还没说过：属实就补进事实（结果可以写估算），不属实就删掉`,
    en: `The cited facts do not say: ${asks.join(", ")}. It may be true but you have not said it: if it is, add it to your facts (an estimate is fine for a result), otherwise drop it` };
  return null;
}

/** The model's answers as drafts: tidied, and each written one (a question without options) checked against the
 *  facts it cites. A choice among the form's options carries no claim to check beyond being one of them. */
export function checkDrafts(qs: Question[], answers: { id: string; answer: string; fact_ids?: number[] }[], facts: CheckFact[], tools: CheckTools, around = ""): Draft[] {
  const byId = new Map(qs.map((x) => [x.id, x]));
  return answers.filter((a) => byId.has(a.id)).map((a) => {
    const x = byId.get(a.id)!;
    const d: Draft = { id: a.id, answer: tidyAnswer(a.answer), fact_ids: (a.fact_ids ?? []).filter((n) => Number.isInteger(n)) };
    if (!d.answer || x.options.length) return d;
    const problem = answerProblem(d.answer, d.fact_ids, facts, tools, `${x.label} ${x.description} ${around}`);
    if (problem) return { ...d, problem };
    const flags = answerFlagsOf(d.answer, d.fact_ids, facts, tools);
    return flags.length ? { ...d, flags } : d;
  });
}

/** Put checked drafts in. state: "running" keeps an unanswered question as kind "ai" with no value (the page says the
 *  answers are still being written); "failed" hands it to the user with the reason; "done" as applyModel does. */
export function applyDrafts(qs: Question[], drafts: Draft[], state: "running" | "done" | "failed" | "none"): Question[] {
  const byId = new Map(drafts.map((d) => [d.id, d]));
  return qs.map((x) => {
    if (x.kind !== "ai") return x;
    const d = byId.get(x.id);
    if (d?.answer && d.problem) return { ...x, kind: "user" as const, value: "", draft: d.answer, hint: { code: "unbacked", ...d.problem } };
    const filled = d?.answer ? applyModel([x], [{ id: x.id, answer: d.answer }])[0] : null;
    if (filled?.kind === "ai") return { ...filled, fact_ids: d!.fact_ids, ...(d!.flags?.length ? { hint: { code: "review", zh: d!.flags.join("、"), en: d!.flags.join(", ") } } : {}) };
    if (state === "running") return x;
    const hint = state === "failed" ? { code: "ai_failed" } : state === "none" ? { code: "ai_none" } : undefined;
    return { ...x, kind: x.required ? "user" as const : "skip" as const, value: "", ...(hint ? { hint } : {}) };
  });
}
