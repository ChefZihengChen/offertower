import "server-only";
import { json, one } from "./db";
import { getFacts, getProfile } from "./feed";
import { asStored, check, filledIn, plainResume, tidy } from "./resume";
import { skillsIn } from "./vocab";
import type { Issue, Resume } from "./types";

// The base resume (PRD F21): the general one-page resume from all the user's facts, checked like every tailored one.
// Each build is a new version; tailoring reads the latest one as a starting point.

export type Base = { version: number; content: Resume & { gaps: string[]; issues: Issue[]; mode: "no_ai" | "agent"; made_at: string } };

export async function latestBase(userId: string) {
  const b = await one<Base>("select version, content from base_resumes where user_id = $1 order by version desc limit 1", [userId]);
  return b && { ...b, content: { ...asStored(b.content), issues: b.content.issues ?? [], gaps: b.content.gaps ?? [] } };
}

/** The base resume, built again from all the facts: the facts as written, grouped the way a resume is (the user's own
 *  AI writes the polished one and hands it in through lib/agent.ts). */
export async function makeBase(userId: string): Promise<Base> {
  const [p, all, last] = await Promise.all([getProfile(userId), getFacts(userId), latestBase(userId)]);
  if (!all.length) throw new Error("no_facts");
  // the same clean-up and checks as a tailored resume (lib/resume.ts): a location or link the facts and header do not
  // hold is taken out, and whatever is still unbacked is listed
  const resume = tidy(filledIn(plainResume(all), all, p), all, p);
  const content = { ...resume, gaps: [] as string[], issues: check(resume, all, p, { skillsIn }), mode: "no_ai", made_at: new Date().toISOString() } as Base["content"];
  // the next version number is taken in the insert itself, so two builds at once cannot ask for the same one
  const row = await one<{ version: number }>(
    `insert into base_resumes (user_id, version, content)
     select $1::uuid, coalesce(max(version), 0) + 1, $2::jsonb from base_resumes where user_id = $1::uuid
     returning version::int`, [userId, json(content)]);
  return { version: row?.version ?? (last?.version ?? 0) + 1, content };
}
