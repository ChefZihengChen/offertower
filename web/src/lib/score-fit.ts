// What the job details say about a match score (components/JobDetail.tsx): how well each part fits, in words and never as points.
// Points would be added up by the reader, and their sum is not the number on the card (lib/score-curve.ts); the product owner's call
// is that the pages do not go into that scale (2026-12-26). Worked out on the server, so the page never gets the points.
import { ageDays, levelOf, seekingOf } from "./labels";
import type { Job, Profile } from "./types";
import { MAJOR_UNSAID, ROLE_POINTS, UGRAD_ONLY_PENALTY, WEIGHT } from "./score-weights";

/** any: the user set no limit there; unsaid: the posting or the profile says nothing about it. */
export type Fit = "strong" | "partial" | "weak" | "unsaid" | "any";
/** Why a score is lower than its parts alone would make it. */
export type Lower = "ugrad" | "marks" | "old" | "undated";
export type ScoreFit = { parts: Record<keyof typeof WEIGHT, Fit>; lower: Lower[] };

type Points = { matched_skills?: string[] | null; role: number; skills: number; level: number; place: number; major: number; penalty: number; age: number };
type Who = Parameters<typeof seekingOf>[0] & Pick<Profile, "target_places" | "degree">;

export function scoreFit(s: Points, job: Job & { ugrad_only?: boolean | null }, p: Who | null, today = new Date()): ScoreFit {
  const by = (k: keyof typeof WEIGHT): Fit => { const share = s[k] / WEIGHT[k]; return share >= 0.8 ? "strong" : share >= 0.3 ? "partial" : "weak"; };
  const places = p?.target_places ?? [];
  const ugrad = !!job.ugrad_only && (p?.degree === "master" || p?.degree === "phd");   // the same condition as in match.ts
  // every skill the posting lists is one the user has: the points are fewer when it lists only one or two, the words are not
  const listed = [...(job.skills ?? []), ...(job.skills_preferred ?? [])], matched = s.matched_skills ?? [];
  const level = (): Fit => {
    const l = levelOf(job), seeking = p ? seekingOf(p, today) : "both";
    if (l === "unclear") return "unsaid";
    if (seeking === (l === "internship" ? "full_time" : "internship")) return "weak";   // the kind of job the user does not look for
    const fit = by("level");
    return fit === "strong" && l !== "internship" && Number(job.exp_min ?? 0) >= 1 ? "partial" : fit;   // it asks for years of experience
  };
  const lower: Lower[] = [];
  if (ugrad) lower.push("ugrad");
  if (s.penalty > (ugrad ? UGRAD_ONLY_PENALTY : 0)) lower.push("marks");
  // a point or two for a posting of a few weeks is not worth a sentence
  if (job.source && !job.posted) lower.push("undated");
  else if (s.age > 0 && ageDays(job, today) > 30) lower.push("old");
  return {
    parts: {
      role: s.role === ROLE_POINTS.any ? "any" : s.role === ROLE_POINTS.unknown ? "unsaid" : by("role"),
      skills: !listed.length ? "unsaid" : listed.every((x) => matched.includes(x)) ? "strong" : by("skills"),
      level: level(),
      // the points are 10 for a place the user chose and 7 for every other
      place: s.place === WEIGHT.place ? "strong" : !places.length || places.includes("anywhere") ? "any" : !job.states?.length && job.workplace !== "remote" ? "unsaid" : "weak",
      major: s.major === MAJOR_UNSAID ? "unsaid" : by("major"),
    },
    lower,
  };
}
