import "server-only";
import { json, one } from "./db";
import { factsOnFile, getFacts, getProfile, stamp } from "./feed";
import { asStored, asWritten, check, filledIn, moment, notPlaced, plainResume, stillRight, takenBack, tidy, type Kept } from "./resume";
import { skillsIn } from "./vocab";
import type { Issue, Resume } from "./types";

// The base resume (PRD F21): the general one-page resume from all the user's facts, checked like every tailored one.
// Each build is a new version; tailoring reads the latest one as a starting point, unless the facts changed since.

/** stale: it was made from other facts than the user has now. Nothing starts from it then, and its page checks every line again. */
export type Base = { version: number; stale: boolean; at: string; content: Resume & { gaps: string[]; issues: Issue[]; mode: "no_ai" | "agent"; made_at: string } };

/** The same rule as for a pack (lib/cards.ts STALE_PACK), for queries on "base_resumes b". */
export const STALE_BASE = `(case when b.made_from is not null then b.made_from <> base_inputs(b.user_id)
  else exists (select 1 from facts f where f.user_id = b.user_id and f.updated_at > b.created_at) end)`;
/** What a base resume written now is made from. Asked before the facts are read (lib/cards.ts packInputs). */
export const baseInputs = async (userId: string) => (await one<{ d: string }>("select base_inputs($1::uuid) as d", [userId]))?.d ?? null;

export async function latestBase(userId: string) {
  const b = await one<Base>(`select b.version, b.content, ${STALE_BASE} as stale, ${stamp("b.created_at")} as at from base_resumes b where b.user_id = $1 order by b.version desc limit 1`, [userId]);
  return b && { ...b, content: { ...asStored(b.content), issues: b.content.issues ?? [], gaps: b.content.gaps ?? [] } };
}

/** A base resume for lib/resume.ts issuesNow. */
export const baseKept = (b: Base): Kept => ({ mode: b.content.mode, resume: b.content, issues: b.content.issues, stale: b.stale, at: b.at });

/** The user calls a line of it still right (lib/resume.ts stillRight), or takes that back (undo). False when that line, or a fact under it, is
 *  not what they saw any more. */
export async function baseStillRight(userId: string, mark: string, undo = false) {
  const [b, onFile, p] = await Promise.all([latestBase(userId), factsOnFile(userId), getProfile(userId)]);
  const held = b && (undo ? takenBack(b.content, mark) : stillRight(baseKept(b), onFile, p, { skillsIn }, mark))?.held;
  // only when no other line was called right in the meantime
  return !!held && !!(await one("update base_resumes set content = content || jsonb_build_object('held', $3::jsonb) where user_id = $1 and version = $2 and coalesce(content->'held', '[]'::jsonb) = $4::jsonb returning version",
    [userId, b!.version, json(held), json(b!.content.held ?? [])]));
}

/** The base resume a job may start from. */
export const baseToStartFrom = async (userId: string) => { const b = await latestBase(userId); return b && !b.stale ? b.content : null; };

/** Keep a new version; its number is taken in the insert itself, so two builds at once cannot ask for the same one. */
export const keepBase = (userId: string, content: Base["content"], madeFrom: string | null) => one<{ version: number }>(
  `insert into base_resumes (user_id, version, content, made_from)
   select $1::uuid, coalesce(max(version), 0) + 1, $2::jsonb, $3 from base_resumes where user_id = $1::uuid
   returning version::int`, [userId, json(content), madeFrom]);

/** The base resume, built again from all the facts: the facts as written, grouped the way a resume is (the user's own
 *  AI writes the polished one and hands it in through lib/agent.ts). */
export async function makeBase(userId: string): Promise<Omit<Base, "stale" | "at">> {
  const from = await baseInputs(userId), read = moment();
  const [p, all, last] = await Promise.all([getProfile(userId), getFacts(userId), latestBase(userId)]);
  if (!all.length) throw new Error("no_facts");
  // the same clean-up and checks as a tailored resume (lib/resume.ts): a location or link the facts and header do not
  // hold is taken out, and whatever is still unbacked is listed
  const resume = tidy(filledIn(plainResume(all), all, p), all, p);
  const left = notPlaced(all);
  const content = { ...asWritten(resume, read), gaps: left ? [left[p?.locale === "en" ? "en" : "zh"]] : [] as string[], issues: check(resume, all, p, { skillsIn }), mode: "no_ai", made_at: new Date().toISOString() } as Base["content"];
  return { version: (await keepBase(userId, content, from))?.version ?? (last?.version ?? 0) + 1, content };
}
