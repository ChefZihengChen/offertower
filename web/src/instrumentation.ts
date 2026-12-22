// Runs once when the server starts: the token and address `node oj.mjs` needs (lib/agent-token.ts).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // first of all: what code this server starts with, so that an update on disk later is seen (lib/guard/code-version.ts)
  (await import("./lib/guard/code-version")).started();
  const { agentToken, noteUrl } = await import("./lib/agent-token");
  agentToken();
  noteUrl(process.env.PORT);
  // the stop marker and the AI log agree, the personal-information file is made (lib/guard)
  (await import("./lib/guard")).startGuard();
  // the job library brings itself up to date in the background (lib/refresh.ts); OJ_AUTO_REFRESH=0 turns it off
  (await import("./lib/refresh")).startAutoRefresh();
  // the daily email check takes in what its last runs left (lib/mail-auto.ts); OJ_MAIL_AUTO=0 turns it off
  (await import("./lib/mail-auto")).startMailAuto();
  // materials the user asked for before the app was closed are gone on with (lib/tailor-run.ts); paused ones are not
  (await import("./lib/tailor-run")).resumeAfterStart();
}
