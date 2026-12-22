// Row shapes the app reads. Numeric columns arrive as strings from Postgres; use Number() where it matters.
import type { InterviewState } from "./interview";

export type Profile = {
  user_id: string;
  display_name: string | null;
  needs_sponsor: boolean | null;
  show_no_sponsor?: boolean;        // needs sponsorship, and wants "JD says no" jobs shown last instead of hidden
  visa_status: string | null;
  school: string | null;
  degree: string | null;
  major: string | null;
  grad_date: string | null;
  target_roles: string[];
  target_places: string[];
  locale: "zh" | "en";
  timezone: string;
  resume_header: ResumeHeader;
  // interview: where the onboarding interview is (lib/interview.ts); base_refresh: when the base resume was last rewritten for it
  onboarding: { path?: "resume" | "chat"; stage?: string; done?: boolean; base_auto?: boolean; lang?: "zh" | "en"; interview?: InterviewState; base_refresh?: string;
    apply_auth?: string;                 // how far the user lets us go: "fill" or "materials" (read it only through lib/apply-auth.ts applyAuth)
    apply_style?: string;                // the older choice (fast, careful, hands_off): no longer written, still read by applyAuth when apply_auth is not set
    f1_work?: string;                    // F-1 students only (DEC-016): "approved", "not_yet" or "unsure" for "is your CPT or OPT approved?" (read it through lib/work-auth.ts)
    fetch_jobs?: "now" | "later";        // the user agreed to fetch real jobs in the background right away ("now") or after the profile is done ("later"); empty = not asked
    email_alerts?: EmailAlerts;        // email tracking later; empty = not asked
    notice_read_at?: string;             // ISO time the user acknowledged the first-use notice (set once)
    voluntary_answers?: Record<string, string>;   // fixed answers to voluntary form questions (lib/voluntary.ts): never shown to the user's AI
    ai_tool?: string;                    // the AI tool the user picked for "Tailor" ("claude" or "codex"): lib/tailor-run.ts falls back to one that is there
    resume_gpa?: boolean };              // true: resumes show the GPA (设置 → 简历写法); off by default (lib/resume.ts gpaShown). Forms still get it
  onboarded_at: string | null;
};

export type EmailAlerts = "yes" | "no" | "later";

export type ResumeHeader = { name?: string; email?: string; phone?: string; linkedin?: string; location?: string; website?: string };

export type Job = {
  job_key: string;
  company: string;
  title: string;
  url: string;
  ats: string;
  board_location: string;
  status: string;
  first_seen: string;
  posted: string | null;      // null: the posting has no date (outside data): the page says nothing about when it was posted, first_seen is only when we first saw it
  /** null: read by this program itself; "stapply": the optional public data (then source_date is the date of that data) */
  source?: string | null;
  source_date?: string | null;
  parse_source: string | null;
  summary: string | null;
  function: string | null;
  seniority: string | null;
  employment_type: string | null;
  workplace: string | null;
  states: string[];
  /** The cities read from board_location ("Chicago, IL"); lib/place.ts placeText() is how a job's place is shown. */
  cities?: string[];
  exp_min: string | null;
  exp_max: string | null;
  degree_min: string | null;
  majors: string[];
  skills: string[];
  skills_preferred: string[];
  languages: string[];
  salary_min: string | null;
  salary_max: string | null;
  salary_period: string | null;
  start_date: string | null;
  grad_window: string | null;
  deadline: string | null;
  sponsor_status: string | null;
  sponsor_quote: string | null;
  sponsor_detail: SponsorDetail | null;
  employer_id: string | null;
};

export type SponsorDetail = {
  jd_quote?: string | null;
  export_license?: boolean;           // some nationalities may need an export license (EAR); a caution, not a filter
  export_quote?: string | null;
  opt?: boolean;                      // the posting says students on OPT or CPT are welcome (read by rules)
  opt_quote?: string | null;
  jd_read_by?: "claude" | "rules";
  match?: string;
  employer?: string;
  approvals_by_year?: Record<string, { initial_approval?: number; continuing_approval?: number; initial_denial?: number; continuing_denial?: number }>;
  lca_by_year?: Record<string, { certified?: number }>;
  last_year?: number | null;
  sources?: { source: string; years: string }[];
  recent_approvals?: number;
  recent_lca?: number;
  recent_years?: { uscis_years?: string[]; uscis_recent?: string[]; lca_years?: string[]; lca_recent?: string[] };
};

export type Card = {
  id: number;
  job_key: string | null;
  custom: CustomJob | null;
  source: "feed" | "search" | "paste";
  score: number | null;
  score_parts: Record<string, unknown> | null;
  reason: { zh: string; en: string } | null;
  decision: "pending" | "saved" | "want" | "skip";
  /** When the user put it in the saved list; stays while the job is being tailored, so taking that back returns it there. */
  saved_at?: string | null;
  skip_reasons: string[];
  prep: "none" | "running" | "ready" | "failed";
  prep_error: string | null;
  apply_clicked: string | null;
  applied_at: string | null;
  created_at: string;
  rank: number | null;
  feed_id: number | null;
};

export type CustomJob = {
  company: string;
  title: string;
  url: string | null;
  jd_text: string;
  location?: string | null;
  sponsor_status?: string | null;
  sponsor_detail?: SponsorDetail | null;
};

/** A card joined with its job (or its pasted job), as the pages show it. */
export type CardView = Card & { job: Job | null;
  /** How the job is applied to (lib/apply-by.ts): "extension" fills the form, "account" needs the user to sign up first. Set by lib/cards.ts. */
  apply_by?: "extension" | "account" | "other" };

export type Fact = {
  id: number;
  kind: string;
  section: string | null;
  // statement and quote: the user's own words, in the user's language (what /profile shows). en: the same statement
  // in plain English, written by the model that extracted the fact or, for older facts, just before a resume is
  // built; cleared when the user edits the fact. org and role: the form a US resume prints; org_orig and role_orig:
  // the user's own spelling when it differs (a Chinese name, an abbreviation). was: what the fact said before each correction
  // of the user's (api/facts), on file only. The four after it are worked out from that whenever facts are read (lib/corrected.mjs):
  // quote is then without what was corrected, quote_before is the whole of it (for /profile; no AI is shown it), gone_dates back no
  // heading, dates_told are the dates on file when another fact's (by) count.
  content: { statement: string; org?: string | null; role?: string | null; start?: string | null; end?: string | null; numbers?: string[]; quote?: string | null;
             /** the user's own name for a kind of fact (kind "other"): "Certificates"; lib/fact-kinds.ts */ category?: string | null;
             /** What the user decided about it on the profile page (lib/fact-groups.ts): the fact it stands under; the ones that look like the same
              *  degree and are not; the dates of a degree to leave out. merged: the fact that was merged into this one, until this one is changed
              *  (on file with both as they were, for Undo: lib/facts-merge.ts; everywhere else only its number). */
             under?: number | null; apart?: number[]; no_dates?: ("start" | "end")[]; merged?: { id: number };
             en?: string | null; org_orig?: string | null; role_orig?: string | null; was?: Was[];
             quote_before?: string | null; gone_dates?: string[]; dates_told?: { start: string | null; end: string | null; by: number } };
  source_turn: number | null;
  confirmed: boolean;
  created_at?: string;
  updated_at?: string;
};
/** What a fact said before the user changed it; deleted: what another fact said, read from the same words, that the user took away. */
export type Was = { statement: string; org?: string | null; role?: string | null; start?: string | null; end?: string | null; org_orig?: string | null; role_orig?: string | null; quote?: string | null; at?: string; deleted?: boolean };

export type Bullet = { heading: string; text: string; fact_ids: number[] };
// fact_ids on a role or a project: the facts its heading line (employer, title, dates, name) rests on. Optional
// because resumes saved before 12/11 do not have it.
export type Resume = {
  education: { school: string; degree: string; location: string | null; start: string | null; end: string | null; details: string[]; fact_ids: number[] }[];
  experience: { org: string; title: string; location: string | null; start: string | null; end: string | null; bullets: Bullet[]; fact_ids?: number[] }[];
  projects: { name: string; start: string | null; end: string | null; link: string | null; bullets: Bullet[]; fact_ids?: number[] }[];
  skills: { category: string; items: string[]; fact_ids: number[] }[];
  // papers, posters and patents, one citation a line; only when the facts have any (resumes before 12/11 have none)
  publications?: { text: string; fact_ids: number[] }[];
  // written by the app only, never taken from an AI (lib/resume.ts asWritten). read: when the facts it was written from were read, like
  // content.was at. held: the lines the user called right, or wrote, after that, each with what its facts said at that moment
  read?: string;
  // by: the mark the user called it right by (Issue confirm), was: what had been kept before that, for taking it back
  held?: ({ text: string; facts: Told[] } & Partial<Agreed>)[];
};
/** What a fact said at a moment that counts for a line; without a statement: it was gone by then. */
export type Told = { id: number; statement?: string | null; org?: string | null; role?: string | null; start?: string | null; end?: string | null; org_orig?: string | null; role_orig?: string | null };
export type Agreed = { by: string; was: Told[] | null };
/** ask: the line may be true but the facts do not say it; the user is asked (and adds it as a fact) before it stays.
 *  now: the user changed a fact under this line, and this is what it says now. confirm: nothing else is wrong with it, so the user may call
 *  it still right by this mark; line, said: which line it is (components/bullets.ts key), and its words. */
export type Issue = { where: string; problem: { zh: string; en: string }; ask?: true; now?: string[]; confirm?: string; line?: string; said?: string };
/** check: the user should look at it before using it (the page marks it in yellow); note says why. fact_ids: what a written one rests on
 *  (not kept before 12/17). held, agreed: like Resume held. now, confirm: worked out when it is read, like Issue. */
export type Answer = { key: string; label: { zh: string; en: string }; value: string; note?: { zh: string; en: string }; check?: boolean; fact_ids?: number[]; held?: Told[]; agreed?: Agreed; now?: string[]; confirm?: string;
  /** the cover letter only: the user's own change to it said more than their facts (why); it is kept, and not sent until it is put right */
  blocked?: { zh: string; en: string } };

/** What the pages say about today. There is no daily limit or goal (DEC-017). applied: jobs marked as applied today;
 *  queued: wanted and not applied yet. */
export type Quota = { applied: number; queued: number };
