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
// logChipsShown; app/help/api/page.tsx for email sync):
//   - writing materials in the background ("Tailor materials", lib/tailor-run.ts): through lib/guard, so it is stopped, logged and
//     can be taken back like the rest.
//   - email sync ("Sync email" and the daily background check, lib/mail-auto-core.ts): through lib/guard. Each run is in the AI
//     record (with who started it), "Stop all AI" ends it and keeps it from starting, and it runs on a subscription only (a
//     pay-per-use login is refused, reason "api_login"). So the record has an "Email sync" filter.
// (The extension's field-by-field filling is not logged; only the hand-over of a job to it is, and the screens say just that.)
export const TAILOR_GUARDED = true;
export const MAIL_GUARDED = true;
export type Covered = { tailor: boolean; mail: boolean };
export const COVERED: Covered = { tailor: TAILOR_GUARDED, mail: MAIL_GUARDED };

// Whether "What AI is doing" (AiStop: the "N running" count and its list) is on the pages. Not yet: app/template.tsx shows only
// GuardBanner (the stopped lines with their "Resume"), and "Stop all AI" is a button on the AI activity page (StopAllButton).
// Until the header has AiStop no sentence may send the user to its list (guard-text.ts: stopTitle); flip to true in the change
// that puts <AiStop /> in the header.
export const RUNNING_LIST_MOUNTED = false;
