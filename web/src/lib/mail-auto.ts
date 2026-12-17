import "server-only";
import { getUser } from "./auth";
import { one, q } from "./db";
import { mailWith } from "./mail-auto-core";
import { clockOf, track } from "./track";

// The daily email check (docs/specs/每天自动看邮件.md): see mail-auto-core.ts for what each call does. Here it is bound to the
// app's database and its one user. Pages never call this on their own: the interface calls /api/mail/* when it opens.
export * from "./mail-auto-core";

export const mail = mailWith({ db: { q, one }, track, userId: async () => (await getUser()).id, clock: clockOf });

/** Once when the server starts (instrumentation.ts): take in what the last runs left and catch up a run the computer slept through.
 *  OJ_MAIL_AUTO=0 switches it off (tests, CI). It does not count as the user opening the page. */
export function startMailAuto() {
  if (process.env.OJ_MAIL_AUTO === "0" || process.env.NODE_ENV === "test") return;
  setTimeout(() => { void mail.open({}).catch((e) => console.error("[open-jobhunt] mail start failed", (e as Error).message)); }, 20_000).unref();
}
