// Experimental (the extension's Workday filling is off unless the user turns it on in its options): what the apply
// page hands the extension for a job on Workday, where the app cannot read the form itself. No questions, only the
// user's own data for the basic fields (extension/workday.js), from the profile and the resume header as they are now.
import type { Profile, ResumeHeader } from "./types";

/** Statuses under which a person may work in the US now, as the form rules read them (app/apply/form-pack.ts). */
export const MAY_WORK = ["f1_student", "f1_opt", "f1_stem_opt", "h1b", "h4_ead", "green_card", "citizen"];

/** A job_key the pipeline wrote for a Workday posting: workday:<tenant>/<wdN>/<site>:<posting>. */
export const isWorkdayKey = (key: string | null | undefined) => /^workday:[a-z0-9-]+\/wd\d+\/[^:/]+:[^:/]+$/i.test(key ?? "");

/** A Workday job page address, as the pipeline stores it: only such an address is handed to the extension. */
export const workdayUrl = (url: string | null | undefined) => (/^https:\/\/[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com\//i.test(url ?? "") ? url! : null);

/** The words Workday's degree lists use. */
const DEGREE_WD: Record<string, string> = { bachelor: "Bachelor's Degree", master: "Master's Degree", phd: "Doctorate" };

export type WorkdayProfile = {
  first: string; last: string; email: string; phone: string; address1: string; city: string; postal: string;
  school: string; degree: string; authorized: "Yes" | ""; sponsor: "Yes" | "No" | "";
};

/** The basic fields. authorized and sponsor carry only what the profile itself says ("" when it does not), and the
 *  extension answers those two questions only with a Yes or No. No street address or postal code is kept anywhere,
 *  so those stay empty; the city is the resume header's location before its first comma. */
export function workdayProfile(p: Pick<Profile, "display_name" | "school" | "degree" | "visa_status" | "needs_sponsor">, h: ResumeHeader): WorkdayProfile {
  const full = (h.name ?? p.display_name ?? "").trim();
  const parts = full.split(/\s+/).filter(Boolean);
  return {
    first: parts[0] ?? "", last: parts.slice(1).join(" "), email: h.email ?? "", phone: h.phone ?? "",
    address1: "", city: (h.location ?? "").split(",")[0].trim(), postal: "",
    school: p.school ?? "", degree: DEGREE_WD[p.degree ?? ""] ?? "",
    authorized: MAY_WORK.includes(p.visa_status ?? "") ? "Yes" : "",
    sponsor: p.needs_sponsor === true ? "Yes" : p.needs_sponsor === false ? "No" : "",
  };
}
