// How a job is applied to, from the hiring system it is on. One function for the card lists and for `oj.mjs jobs pick`.
//   extension: Greenhouse, Ashby and Lever forms, which the browser extension fills with no account.
//   account:   systems that make the applicant sign up or sign in first (Workday and similar). The user does that part.
//   other:     anything else (a sample job, a pasted posting, a board we do not read).
// No imports, so a plain Node test can load it.

export type ApplyBy = "extension" | "account" | "other";

const EXTENSION = new Set(["greenhouse", "ashby", "lever"]);
const ACCOUNT = new Set(["workday", "icims", "taleo", "successfactors", "oracle", "oraclecloud"]);

export function applyBy(job: { ats?: string | null; job_key?: string | null } | null | undefined): ApplyBy {
  if (!job) return "other";
  const ats = (job.ats || (job.job_key ?? "").split(":")[0] || "").toLowerCase();
  return EXTENSION.has(ats) ? "extension" : ACCOUNT.has(ats) ? "account" : "other";
}
