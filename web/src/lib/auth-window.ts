// The small window of the computer itself that asks the user, and only the user, whether the app may do more than they allowed before
// (lib/apply-auth-cmd.ts). The app's own server opens it, never the AI's command; the AI gets the answer and has no way in here to give one.
// Mac only: another system, or a Mac where no window can be shown (nobody at the screen), says "none" and nothing is changed.
// Node's own modules only, so a plain Node test can load it.
//
// For the tests: OJ_ALLOW_WINDOW names a program to start instead. A test run (OJ_NEXT_DIST, CI, node --test) that names none shows no window,
// and a run that is not a test never looks at that variable.
import { execFile } from "node:child_process";
import { isTestRun } from "./ai-cli.ts";

/** allow: the user pressed it. deny: they said no. none: no window could be shown, or nobody answered in time. */
export type WindowAnswer = "allow" | "deny" | "none";
export const WINDOW_SECONDS = 90;

// Fixed text goes in as arguments, never into the script. "Don't allow" is the default button: Return alone never allows anything.
const SCRIPT = `on run argv
  tell current application to activate
  set r to display dialog (item 1 of argv) with title (item 2 of argv) buttons {item 3 of argv, item 4 of argv} default button 1 with icon caution giving up after ${WINDOW_SECONDS}
  if gave up of r then return "none"
  if button returned of r is (item 4 of argv) then return "allow"
  return "deny"
end run`;

/** What the program printed, read strictly: the one word "allow" and a clean exit; anything unclear is never a yes. */
export const readAnswer = (failed: boolean, printed: string): WindowAnswer => {
  const w = printed.trim();
  return failed ? "none" : w === "allow" || w === "deny" ? w : "none";
};

export function askInWindow(o: { text: string; title: string; no: string; yes: string }, env: Record<string, string | undefined> = process.env, platform: string = process.platform): Promise<WindowAnswer> {
  const test = isTestRun(env), stand = test ? env.OJ_ALLOW_WINDOW : undefined;
  if (test ? !stand : platform !== "darwin") return Promise.resolve("none");
  const args = [o.text, o.title, o.no, o.yes];
  const [cmd, argv] = stand ? [stand, args] : ["/usr/bin/osascript", ["-e", SCRIPT, ...args]];
  return new Promise((resolve) => {
    execFile(/* turbopackIgnore: true */ cmd, argv, { timeout: (WINDOW_SECONDS + 10) * 1000, encoding: "utf8", maxBuffer: 64 * 1024, env: { PATH: env.PATH ?? "/usr/bin:/bin" } as unknown as NodeJS.ProcessEnv }, (err, stdout) => resolve(readAnswer(!!err, String(stdout ?? ""))));
  });
}
