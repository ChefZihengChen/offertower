// Beta (the extension's Workday filling is on by default; the user can switch it off in its options): what the apply
// page hands the extension for a job on Workday, where the app cannot read the form itself. No questions, only the
// user's own data for the basic fields (extension/workday.js), from the profile and the resume header as they are now.
import type { Profile, ResumeHeader } from "./types";
import { sponsorAnswer } from "./work-auth.ts";

/** A job_key the pipeline wrote for a Workday posting: workday:<tenant>/<wdN>/<site>:<posting>. */
export const isWorkdayKey = (key: string | null | undefined) => /^workday:[a-z0-9-]+\/wd\d+\/[^:/]+:[^:/]+$/i.test(key ?? "");

/** A Workday job page address, as the pipeline stores it: only such an address is handed to the extension. */
export const workdayUrl = (url: string | null | undefined) => (/^https:\/\/[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com\//i.test(url ?? "") ? url! : null);

/** The words Workday's degree lists use. */
const DEGREE_WD: Record<string, string> = { bachelor: "Bachelor's Degree", master: "Master's Degree", phd: "Doctorate" };

export type WorkdayProfile = {
  first: string; last: string; email: string; phone: string; address1: string; city: string; postal: string;
  school: string; degree: string; authorized: "Yes" | ""; sponsor: "Yes" | "No" | "";
  free: boolean;   // the status may work for anyone with no end date (citizen, green card)
  /** The profile's one status as a fixed word, for the questions that ask which status the user holds ("Do you have a green card?", a list of
   *  statuses): one of STATUS_WORDS, or "" when the profile has none or says "other". Nothing else about it (no dates, numbers or documents)
   *  leaves the app, and the extension keeps it only in the browser's session storage with the rest of the pack. */
  status: string;
};
/** The statuses the extension may be told (labels.ts VISA without "other"). */
export const STATUS_WORDS = ["citizen", "green_card", "f1_student", "f1_opt", "f1_stem_opt", "h1b", "h4_ead"];

/** The basic fields. authorized and sponsor carry only what the profile itself says ("" when it does not), and the
 *  extension answers those two questions only with a Yes or No. No street address or postal code is kept anywhere,
 *  so those stay empty; the city is the resume header's location before its first comma. */
export function workdayProfile(p: Pick<Profile, "display_name" | "school" | "degree" | "needs_sponsor"> & { visa_status?: string | null }, h: ResumeHeader, mayWorkNow: boolean, free: boolean): WorkdayProfile {
  // mayWorkNow comes from lib/work-auth.ts mayWork(visa_status, onboarding): the one rule (an F-1 student only once the user says the CPT or OPT is approved, DEC-016)
  const full = (h.name ?? p.display_name ?? "").trim();
  const parts = full.split(/\s+/).filter(Boolean);
  return {
    first: parts[0] ?? "", last: parts.slice(1).join(" "), email: h.email ?? "", phone: h.phone ?? "",
    address1: "", city: (h.location ?? "").split(",")[0].trim(), postal: "",
    school: p.school ?? "", degree: DEGREE_WD[p.degree ?? ""] ?? "",
    authorized: mayWorkNow ? "Yes" : "",
    sponsor: sponsorAnswer(p.visa_status, p.needs_sponsor),
    free,
    status: STATUS_WORDS.includes(p.visa_status ?? "") ? p.visa_status! : "",
  };
}
