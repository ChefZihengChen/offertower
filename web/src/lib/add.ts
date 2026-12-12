import "server-only";
import { cleanCompany, payFields, payIn, type CustomPay } from "@/app/add/posting";
import { one } from "./db";
import { JOB_COLS } from "./match";
import type { Job } from "./types";

// Reading a pasted job link (PRD F16). Only the public job APIs of the applicant systems the pipeline already reads are
// fetched (Greenhouse, Lever, Ashby); any other address is never requested by the server: the user pastes the JD text.

// pay: text from the hiring system that states the pay apart from the description (Ashby's compensation summary)
type Read = { company: string; title: string; url: string; location: string | null; jd_text: string; pay?: string | null };
/** A posting as read, with its pay range when it states one (QA P1-9), as library jobs carry theirs. */
export type Fetched = Omit<Read, "pay"> & CustomPay;

const strip = (h: string) => h.replace(/<\/(p|li|h\d|div|br)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
const unescape = (h: string) => h.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const titleCase = (s: string) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

async function getJson(url: string) {
  const r = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(12000), redirect: "error" });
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
export async function fetchPosting(raw: string): Promise<Fetched | null> {
  const got = await fetchRaw(raw);
  if (!got || !got.title || !got.jd_text.trim()) return null;
  const { pay, ...rest } = got;
  // a board is sometimes named for where the posting is shown ("Acme - Website & LinkedIn"): the employer's name is kept
  return { ...rest, company: cleanCompany(String(got.company)).slice(0, 200), title: String(got.title).slice(0, 300), jd_text: got.jd_text.slice(0, JD_MAX),
    ...payFields(payIn(pay) ?? payIn(got.jd_text)) };
}

async function fetchRaw(raw: string): Promise<Read | null> {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const parts = u.pathname.split("/").filter(Boolean);
  const host = u.hostname.toLowerCase();
  try {
    if ((host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") && parts.length >= 3 && parts[1] === "jobs") {
      const [board, , id] = parts;
      const d = await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs/${encodeURIComponent(id)}`);
      return { company: d.company_name ?? titleCase(board), title: d.title, url: d.absolute_url ?? raw, location: d.location?.name ?? null, jd_text: strip(unescape(d.content ?? "")) };
    }
    if (host === "jobs.lever.co" && parts.length >= 2) {
      const [co, id] = parts;
      const d = await getJson(`https://api.lever.co/v0/postings/${encodeURIComponent(co)}/${encodeURIComponent(id)}`);
      const lists = (d.lists ?? []).map((l: { text: string; content: string }) => `${l.text}\n${strip(l.content)}`).join("\n");
      return { company: titleCase(co), title: d.text, url: d.hostedUrl ?? raw, location: d.categories?.location ?? null,
        jd_text: [d.descriptionPlain ?? strip(d.description ?? ""), lists, d.additionalPlain ?? ""].filter(Boolean).join("\n") };
    }
    if (host === "jobs.ashbyhq.com" && parts.length >= 2) {
      const [org, id] = parts;
      const d = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(org)}?includeCompensation=true`);
      const j = (d.jobs ?? []).find((x: { id: string }) => x.id === id);
      if (!j) return null;
      return { company: titleCase(org), title: j.title, url: j.jobUrl ?? raw, location: j.location ?? null, jd_text: j.descriptionPlain ?? strip(j.descriptionHtml ?? ""),
        pay: j.compensation?.scrapeableCompensationSalarySummary ?? j.compensation?.compensationTierSummary ?? null };
    }
  } catch {
    return null;
  }
  return null;
}
