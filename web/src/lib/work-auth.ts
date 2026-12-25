// "May this person work in the US today?" as the profile can say it (DEC-016). No imports, no server-only: the server routes, the profile page, the
// tests and the form rules all read it through mayWork().
//   Every status in MAY_WORK may work, EXCEPT an F-1 student who has not said their CPT or OPT is approved: school-year F-1 status alone is no permission
//   to work, so for f1_student the answer is Yes only when the user said "approved" (profiles.onboarding.f1_work). "not yet", "not sure" and no answer
//   all leave the question to the user; the app never answers No for them.

export const F1_WORK_VALUES = ["approved", "not_yet", "unsure"] as const;
export type F1Work = (typeof F1_WORK_VALUES)[number];
export const isF1Work = (v: unknown): v is F1Work => typeof v === "string" && (F1_WORK_VALUES as readonly string[]).includes(v);

/** Statuses that may work. (f1_student is in the list but needs the user's "approved": see mayWork.) */
export const MAY_WORK = ["f1_student", "f1_opt", "f1_stem_opt", "h1b", "h4_ead", "green_card", "citizen"];

/** Statuses that may work for anyone with no end date (same set as FREE in lib/form.ts). The extension is told this yes/no, and for the questions that
 *  ask which status the user holds the status word itself (lib/workday-pack.ts STATUS_WORDS), nothing more. */
export const freeToWork = (visaStatus: string | null | undefined) => visaStatus === "citizen" || visaStatus === "green_card";

/** The user's answer to "has your CPT or OPT been approved?", from a profile's onboarding object; null when not answered (or not a value we know). */
export function f1Work(onboarding: unknown): F1Work | null {
  const o = (onboarding && typeof onboarding === "object" ? onboarding : {}) as Record<string, unknown>;
  return isF1Work(o.f1_work) ? o.f1_work : null;
}

/** The one place that says whether a profile counts as "may work": a status in MAY_WORK, and for f1_student only when the user said the CPT or OPT is approved. */
export function mayWork(visaStatus: string | null | undefined, onboarding: unknown): boolean {
  const v = visaStatus ?? "";
  if (!MAY_WORK.includes(v)) return false;
  return v === "f1_student" ? f1Work(onboarding) === "approved" : true;
}

/** An F-1 student who has not yet said "approved": the profile page asks them (and the questions about working stay the user's). */
export const f1WorkMissing = (visaStatus: string | null | undefined, onboarding: unknown) => visaStatus === "f1_student" && f1Work(onboarding) === null;

/** F-1 in any of its forms: in school (CPT included), OPT, STEM OPT. */
export const F1_FAMILY = ["f1_student", "f1_opt", "f1_stem_opt"];
export const isF1 = (visaStatus: string | null | undefined) => F1_FAMILY.includes(visaStatus ?? "");

/** What forms say to "will you now or in the future require sponsorship?": "Yes", "No", or "" (left to the user). The one place this is decided, for the
 *  web page, the extension's Workday pack and the settings page.
 *  On F-1 it is always Yes, whatever profiles.needs_sponsor holds: the work permission of OPT and CPT ends, and staying in the job after that usually takes
 *  an employer's sponsorship. Not planning to try for an H-1B, or to stay long, is the user's own plan: it does not turn the answer into a No and is
 *  written on no form. For every other status the user's own answer stands. */
export function sponsorAnswer(visaStatus: string | null | undefined, needsSponsor: boolean | null | undefined): "Yes" | "No" | "" {
  if (isF1(visaStatus)) return "Yes";
  return needsSponsor === true ? "Yes" : needsSponsor === false ? "No" : "";
}

/** The profile of someone on F-1 says "no sponsorship needed" while the forms say Yes. The saved answer is left as the user gave it (it still decides what
 *  the job library shows); the profile and settings pages say so and offer to change it. */
export const sponsorDiffers = (visaStatus: string | null | undefined, needsSponsor: boolean | null | undefined) => isF1(visaStatus) && needsSponsor === false;

/** The line under "need sponsorship" in a job's common answers: why it is what it is. */
export const sponsorNote = (visa: string | null | undefined): { zh: string; en: string } => (isF1(visa)
  ? { zh: "你的身份是 F-1，这一题一律答 Yes：OPT、CPT 有期限，到期后想继续做下去一般要雇主担保。你自己以后怎么打算，不用写在申请表上。", en: "You are on F-1, so this is always Yes: OPT and CPT end, and staying in the job after that usually takes an employer's sponsorship. Your own plans do not go on the form." }
  : { zh: "按你建档时的回答。如实回答，不要为了过筛选改答案。", en: "From your answer in onboarding. Answer truthfully." });
