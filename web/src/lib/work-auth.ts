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
