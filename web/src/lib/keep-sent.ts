// What was handed in stays what the pages show. A resume written before the app asked for months gets them when it is shown
// (lib/resume.ts asKept), and a job that is applied to is not filled in any more: so at the moment a job is marked as applied,
// the months shown then are written into its resume. Nothing else of the pack changes: no new version, no new "updated" time.
// The database and the facts are passed in, so a plain Node test can run it (scripts/degree-months.test.mjs).
import { monthsKept } from "./resume.ts";
import type { Db } from "./track-core.ts";
import type { Fact, Profile, Resume } from "./types";

export function keepSentWith({ q, one }: Db, read: (userId: string) => Promise<{ facts: Fact[]; who: Profile | null | undefined }>) {
  return async (userId: string, cardId: number) => {
    try {
      const pack = await one<{ resume: Resume }>("select resume from packs where card_id = $1 and user_id = $2", [cardId, userId]);
      if (!pack) return;
      const { facts, who } = await read(userId);
      const kept = monthsKept(pack.resume, facts, who);
      if (kept !== pack.resume) await q("update packs set resume = $3::jsonb where card_id = $1 and user_id = $2", [cardId, userId, JSON.stringify(kept)]);
    } catch (e) {
      // the job is applied to either way; only the kind of error is printed (a message may quote the resume)
      console.error(`keeping the sent resume failed: ${e instanceof Error ? e.name : "error"}`);
    }
  };
}
