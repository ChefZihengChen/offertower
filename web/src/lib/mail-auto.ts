import "server-only";
import { getUser } from "./auth";
import { DEV_DIR, one, q, sub } from "./db";
import { guard } from "./guard";
import { mailWith } from "./mail-auto-core";
import { clockOf, track } from "./track";

// The daily email check (docs/specs/每天自动看邮件.md): see mail-auto-core.ts for what each call does. Here it is bound to the
// app's database and its one user. Pages never call this on their own: the interface calls /api/mail/* when it opens.
export * from "./mail-auto-core";

// The shared guard layer (lib/guard) is part of it: the stop marker (also read by the runner), the AI log, the processes to kill, the logged
// write that can be taken back. The data folder is told to the runner, which reads the marker there as well as in its own folder.
export const mail = mailWith({ db: { q, one }, sub, track, userId: async () => (await getUser()).id, clock: clockOf, guard, dataDir: DEV_DIR,
  // (loaded when needed: lib/agent.ts itself uses the guard, which uses this file)
  tasks: { close: async (u, c) => (await import("./agent")).closeTailorTask(u, c), reopen: async (u, c) => (await import("./agent")).ensureTailorTask(u, c) } });

/** Once when the server starts (instrumentation.ts): take in what the last runs left and catch up a run the computer slept through.
 *  OJ_MAIL_AUTO=0 switches it off (tests, CI). It does not count as the user opening the page. */
export function startMailAuto() {
  if (process.env.OJ_MAIL_AUTO === "0" || process.env.NODE_ENV === "test") return;
  setTimeout(() => { void mail.open({}).catch((e) => console.error("[open-jobhunt] mail start failed", (e as Error).message)); }, 20_000).unref();
}
