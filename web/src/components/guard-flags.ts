// Whether the profile shows the "Allow API billing" switch (docs/specs/AI底线_设计.md 3.2).
// It was off until something in this app started an AI by itself through the guard: before that, nothing here could be paid by
// API and a switch would have promised what does not happen. On since "Tailor materials" writes in the background through
// lib/guard (lib/tailor-run.ts, lib/ai-cli.ts): with the switch off only the tool's subscription passes, with it on a key that
// bills by use passes too, up to the day's number (scripts/tailor-guard.test.mjs, "billing by use"). OJ_API_SWITCH=1 still
// shows it whatever this says.
export const API_SWITCH_READY = true;

/** Read on the server (the profile page passes it down). */
export const apiSwitchLive = () => API_SWITCH_READY || process.env.OJ_API_SWITCH === "1";

// What the AI record and the stop button may say they cover. The guard always sees what the user's AI does from a chat
// (through oj.mjs: reading the profile, changing the profile and facts, handing in a resume, adding a job, recording an
// application's progress) and the hand-over of a job to the extension. For what this app starts by itself there is a switch each,
// and the screens say of each only what its switch says (guard-text.ts: logIntro, logEmpty, profileLogLine, stoppedRest,
// logChipsShown; app/help/api/page.tsx for the email check):
//   - writing materials in the background ("Tailor materials", lib/tailor-run.ts): through lib/guard, so it is stopped, logged and
//     can be taken back like the rest.
//   - the daily email check: not started by this app yet. Flip MAIL_GUARDED in the change that connects it.
// (The extension's field-by-field filling is not logged; only the hand-over of a job to it is, and the screens say just that.)
export const TAILOR_GUARDED = true;
export const MAIL_GUARDED = false;
export type Covered = { tailor: boolean; mail: boolean };
export const COVERED: Covered = { tailor: TAILOR_GUARDED, mail: MAIL_GUARDED };
