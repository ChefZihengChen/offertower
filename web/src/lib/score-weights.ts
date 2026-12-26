// What each part of the match score can give at most (100 in all), and the points with a meaning of their own. lib/match.ts scores
// with these and the job details put them into words (lib/score-fit.ts). Plain module, no server code.
//
// Changed 2026-12-26 (product owner: skills should count for less): direction 30 -> 35, skills 30 -> 20, level 20 -> 25; place and
// major stay at 10. Words a posting happens to list say less about the fit than the kind of work and the experience it asks for.
// SCORE_VERSION is saved with every score. After another change of the numbers, raise it and put the saved cards right in a new
// file under db/parts (99_score_weights.sql did it for version 2).
export const SCORE_VERSION = 2;
export const WEIGHT = { role: 35, skills: 20, level: 25, place: 10, major: 10 } as const;

/** Direction points: the job's direction is one the user chose; only its second function is; it is close to one; it overlaps one;
 *  no direction could be read from the posting. A job in a direction unrelated to all of the user's (or "other") gets 0; a user
 *  who chose no direction gives every job `any`. */
export const ROLE_POINTS = { same: WEIGHT.role, second: 23, close: 21, overlap: 12, unknown: 6, any: 18 } as const;
/** The posting lists no skills. */
export const SKILLS_UNLISTED = 7;
/** The posting names no majors, or the user gave none. */
export const MAJOR_UNSAID = 5;
/** Points off a job whose text says it is only for undergraduates, for a master's or PhD student (db/parts/97_degree_only.sql). */
export const UGRAD_ONLY_PENALTY = 30;
