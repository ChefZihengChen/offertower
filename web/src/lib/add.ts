import "server-only";
import { cleanCompany, guessPosting, payFields, payIn, type CustomPay } from "@/app/add/posting";
import { one } from "./db";
import { outbound } from "./guard/outbound";
import { JOB_COLS } from "./match";
import { extractPosting, fetchHtml, isLinkedInUrl, strip } from "./page-read";
import type { Job } from "./types";

// Reading a pasted job link (PRD F16). The public job APIs of Greenhouse, Lever and Ashby are read as before. Any other
// http(s) address is tried too (lib/page-read.ts): the page is fetched by the server, but only after the address guard
// (no loopback, private, link-local, unique-local or CGNAT address, no localhost/.local names; checked again on every
// redirect) and the posting is read from its JSON-LD JobPosting or its visible text. A page that gives under 200
// characters (login wall, blocked) is answered "need_text": the user pastes the JD. What is read is data only.

// pay: text from the hiring system that states the pay apart from the description (Ashby's compensation summary)
type Read = { company: string; title: string; url: string; location: string | null; jd_text: string; pay?: string | null };
/** A posting as read, with its pay range when it states one (QA P1-9), as library jobs carry theirs. */
export type Fetched = Omit<Read, "pay"> & CustomPay;

const unescape = (h: string) => h.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const titleCase = (s: string) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

async function getJson(url: string) {
  const r = await outbound("posting-api", url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(12000), redirect: "error" });
  if (!r.ok) throw new Error(`http ${r.status}`);
  return r.json();
}

/** A posting is never longer than this in any honest case; more is cut before it is stored or sent to a model (L8). */
export const JD_MAX = 40000;

/** An open job already in the table with this link. A closed one does not match (its text may be gone, and nobody
 *  should prepare an application to it): the link is then read from the hiring system like any other, which answers
 *  only if the posting is in fact still up. */
export async function knownJob(url: string) {
  const clean = url.split(/[?#]/)[0].replace(/\/+$/, "");
  return one<Job>(`select ${JOB_COLS} from jobs where (url = $1 or url = $2 or url like $3) and status = 'open'
                     and coalesce(jd_text, '') <> '' limit 1`, [url, clean, `${clean}?%`]);
}

/** Fetch a posting from a known applicant system; null when the address is not one (the user then pastes the JD). */
export async function fetchPosting(raw: string): Promise<Fetched | null | "linkedin"> {
  // LinkedIn is not requested at all, and no job from there is read: the user pastes the text
  if (isLinkedInUrl(raw)) return "linkedin";
  const got = await fetchRaw(raw);
  if (got === "linkedin") return "linkedin";
  if (!got || !got.title || !got.jd_text.trim()) return null;
  const { pay, ...rest } = got;
  // a pay range the hiring system states apart from the text is added to the text, so the user sees it and the card keeps it
  if (pay && !payIn(got.jd_text)) got.jd_text = `${got.jd_text}\n\nPay: ${pay}`;
  // a board is sometimes named for where the posting is shown ("Acme - Website & LinkedIn"): the employer's name is kept
  return { ...rest, company: cleanCompany(String(got.company)).slice(0, 200), title: String(got.title).slice(0, 300), jd_text: got.jd_text.slice(0, JD_MAX),
    ...payFields(payIn(got.jd_text) ?? payIn(pay)) };
}

async function fetchRaw(raw: string): Promise<Read | null | "linkedin"> {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const parts = u.pathname.split("/").filter(Boolean);
  const host = u.hostname.toLowerCase();
  try {
    if (u.protocol === "https:" && (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") && parts.length >= 3 && parts[1] === "jobs") {
      const [board, , id] = parts;
      const d = await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs/${encodeURIComponent(id)}`);
      return { company: d.company_name ?? titleCase(board), title: d.title, url: d.absolute_url ?? raw, location: d.location?.name ?? null, jd_text: strip(unescape(d.content ?? "")) };
    }
    if (u.protocol === "https:" && host === "jobs.lever.co" && parts.length >= 2) {
      const [co, id] = parts;
      const d = await getJson(`https://api.lever.co/v0/postings/${encodeURIComponent(co)}/${encodeURIComponent(id)}`);
      const lists = (d.lists ?? []).map((l: { text: string; content: string }) => `${l.text}\n${strip(l.content)}`).join("\n");
      return { company: titleCase(co), title: d.text, url: d.hostedUrl ?? raw, location: d.categories?.location ?? null,
        jd_text: [d.descriptionPlain ?? strip(d.description ?? ""), lists, d.additionalPlain ?? ""].filter(Boolean).join("\n") };
    }
    if (u.protocol === "https:" && host === "jobs.ashbyhq.com" && parts.length >= 2) {
      const [org, id] = parts;
      const d = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(org)}?includeCompensation=true`);
      const j = (d.jobs ?? []).find((x: { id: string }) => x.id === id);
      if (j) return { company: titleCase(org), title: j.title, url: j.jobUrl ?? raw, location: j.location ?? null, jd_text: j.descriptionPlain ?? strip(j.descriptionHtml ?? ""),
        pay: j.compensation?.scrapeableCompensationSalarySummary ?? j.compensation?.compensationTierSummary ?? null };
    }
  } catch {
    return null;
  }
  return readAnyPage(raw);
}

/** Any other web page: its JSON-LD posting, else its title and visible text. Null when nothing readable came back. */
async function readAnyPage(raw: string): Promise<Read | null | "linkedin"> {
  const page = await fetchHtml(raw);
  if (!page) return null;
  if ("linkedin" in page) return "linkedin";   // the address led to LinkedIn: stopped there
  const p = extractPosting(page.html, page.url);
  if (p.jd_text.trim().length < 200) return null;
  const guess = guessPosting(p.jd_text);
  return { ...p, title: p.title || guess.title, company: p.company || guess.company };
}
