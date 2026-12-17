// Whether the profile shows the "Allow API billing" switch (docs/specs/AI底线_设计.md 3.2).
// It was off until something in this app started an AI by itself through the guard: before that, nothing here could be paid by
// API and a switch would have promised what does not happen. On since "Tailor materials" writes in the background through
// lib/guard (lib/tailor-run.ts, lib/ai-cli.ts): with the switch off only the tool's subscription passes, with it on a key that
// bills by use passes too, up to the day's number (scripts/tailor-guard.test.mjs, "billing by use"). OJ_API_SWITCH=1 still
// shows it whatever this says.
export const API_SWITCH_READY = true;

/** Read on the server (the profile page passes it down). */
export const apiSwitchLive = () => API_SWITCH_READY || process.env.OJ_API_SWITCH === "1";

// What the AI record and the stop button may say they cover. Today the guard sees what the user's AI does from a chat
// (through oj.mjs: reading the profile, changing the profile and facts, handing in a resume, adding a job, recording an
// application's progress) and the hand-over of a job to the extension. Background writing and the email check are not
// started by this app yet, and the extension's field-by-field filling is not logged. Until all three go through lib/guard
// the screens say only the first part (guard-text.ts: logIntro, logEmpty, profileLogLine, stoppedRest, logChipsShown).
// Flip to true in the change that connects the last of them; the longer wording is already written.
export const BACKGROUND_AI_GUARDED = false;
