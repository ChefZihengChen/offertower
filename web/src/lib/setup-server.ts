import "server-only";
import { answers as savedAnswers } from "./answers-server";
import { one } from "./db";
import { getFacts, getProfile, LOCAL_ZONE } from "./feed";
import { seekingOf } from "./labels";
import { setupHushed, setupLeft, toldEnough, type LeftItem, type SetupInput } from "./setup";

/** Everything setupLeft needs, read for one user. */
export async function setupInputOf(userId: string): Promise<SetupInput | null> {
  const [p, facts, base, saved, edu] = await Promise.all([getProfile(userId),
    getFacts(userId),
    one<{ n: number }>("select 1 as n from base_resumes where user_id = $1 limit 1", [userId]),
    savedAnswers.list(userId, LOCAL_ZONE),
    // the graduation month the old resume gave (the latest end of a degree): offered in the month box, the user confirms it
    one<{ e: string | null }>("select max(left(content->>'end', 7)) as e from facts where user_id = $1 and kind = 'education' and content->>'end' ~ '^[0-9]{4}-[0-9]{2}'", [userId])]);
  if (!p) return null;
  const grad = p.grad_date?.slice(0, 7) ?? null;
  return { profile: p, facts: facts.length, base: !!base, told: toldEnough(facts, p.onboarding), grad_hint: edu?.e ?? null, answers: Object.fromEntries(saved.items.map((i) => [i.key, i.set])),
    interns: seekingOf({ seeking: (p as { seeking?: string | null }).seeking, grad_date: grad }) !== "full_time" && !graduated(grad) };
}

/** A graduation month that has gone by: back to school after an internship does not apply. */
const graduated = (grad: string | null) => !!grad && grad < new Date().toISOString().slice(0, 7);

/** What is still open for this user, and whether they asked not to be reminded of the optional ones. asking: for the user's AI, which asks them. */
export async function leftFor(userId: string, asking = false): Promise<{ left: LeftItem[]; hushed: boolean }> {
  const i = await setupInputOf(userId);
  return i ? { left: setupLeft(i, asking), hushed: setupHushed(i.profile.onboarding) } : { left: [], hushed: false };
}
