// What the user's AI may be handed, by field: a list per action, applied in code. A field that is not on the list
// does not go out, so a column added to the profile tomorrow stays private until someone writes it here.
// (docs/specs/AI底线.md 4.4, point 1)

type Obj = Record<string, unknown>;

/** The profile fields that identify the person. `profile get` says only whether each is filled in. */
export const PRIVATE_PROFILE = ["display_name", "needs_sponsor", "visa_status", "resume_header"] as const;
export const PRIVATE_HEADER = ["name", "email", "phone", "linkedin", "website", "location"] as const;

const filled = (v: unknown) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0);

/** The profile as the AI gets it by default: no name, email, phone, links, location, status or sponsorship answer, only
 *  `private_filled` saying which of them are set. With `reveal` (the command `profile get --reveal`, logged on its own)
 *  the values are given as they are. */
export function profileForAi(profile: Obj, reveal: boolean): Obj {
  if (reveal) return { ...profile, private_filled: undefined };
  const out: Obj = { ...profile };
  const header = (profile.resume_header ?? {}) as Obj;
  const state: Obj = {};
  for (const k of PRIVATE_PROFILE) { if (k !== "resume_header") state[k] = filled(profile[k]); delete out[k]; }
  state.resume_header = Object.fromEntries(PRIVATE_HEADER.map((k) => [k, filled(header[k])]));
  return { ...out, private_filled: state };
}

/** What `task get` may hold, at the top level. */
export const TASK_GET_FIELDS = ["ok", "task", "facts", "needs_english", "target_roles", "gaps_language", "rules", "writing", "resume_schema", "submit", "review_rules", "result",
  "job", "posting", "posting_note", "base_resume", "questions",
  // cover_letter: true when the form takes one. legal_questions: words of the form only (lib/form.ts legalAsk), nothing of the user's status.
  // needs, why_answers: what this application asks for (lib/needs.ts), from its form and posting only
  "cover_letter", "legal_questions", "needs", "why_answers"] as const;

export function onlyFields(o: Obj, allowed: readonly string[]): Obj {
  return Object.fromEntries(Object.entries(o).filter(([k]) => allowed.includes(k)));
}
