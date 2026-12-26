// How far the user lets the app and their AI go when applying (profiles.onboarding.apply_auth). No imports, no
// server-only: the server routes, the profile page and the tests all read it through applyAuth().
//   fill:      the extension fills the application form; the user checks it and clicks Submit.
//   materials: only the user's personal information is used, to write the resume and answers; the user fills the form.
// A third level (every apply action, Submit included) is not built and has no value here: a stored "submit", or any other
// value we do not know, counts as the LOWEST level, never a higher one.

export const APPLY_AUTH_VALUES = ["fill", "materials"] as const;
export type ApplyAuth = (typeof APPLY_AUTH_VALUES)[number];

export const isApplyAuth = (v: unknown): v is ApplyAuth => typeof v === "string" && (APPLY_AUTH_VALUES as readonly string[]).includes(v);

/** Did the user choose it themselves? A valid apply_auth, or an older apply_style they picked (fast, careful, hands_off), counts. */
export function applyAuthChosen(onboarding: unknown): boolean {
  const o = (onboarding && typeof onboarding === "object" ? onboarding : {}) as Record<string, unknown>;
  if (o.apply_auth !== undefined && o.apply_auth !== null) return isApplyAuth(o.apply_auth);
  return o.apply_style === "fast" || o.apply_style === "careful" || o.apply_style === "hands_off";
}

/** Would this value allow more than what is in force? Only the user's own click may do that (lib/apply-auth-cmd.ts). */
export const raises = (onboarding: unknown, to: ApplyAuth): boolean => to === "fill" && applyAuth(onboarding) !== "fill";

/** The authorization in force, from a profile's onboarding object. The one place that reads apply_auth / apply_style.
 *  - a valid apply_auth wins; apply_style is not looked at once the user has saved one;
 *  - an apply_auth that is not valid (a value we do not know, "submit" included) is "materials";
 *  - none saved: the older apply_style decides (careful -> materials; fast, hands_off or empty -> fill; an unknown one -> materials). */
export function applyAuth(onboarding: unknown): ApplyAuth {
  const o = (onboarding && typeof onboarding === "object" ? onboarding : {}) as Record<string, unknown>;
  if (o.apply_auth !== undefined && o.apply_auth !== null) return isApplyAuth(o.apply_auth) ? o.apply_auth : "materials";
  const s = o.apply_style;
  if (s === undefined || s === null || s === "") return "fill";
  return s === "fast" || s === "hands_off" ? "fill" : "materials";
}
