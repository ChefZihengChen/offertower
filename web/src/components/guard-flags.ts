// Whether the profile shows the "Allow API billing" switch (docs/specs/AI底线_设计.md 3.2).
// Off until something in this app starts an AI by itself through the guard (background writing, the email check):
// before that, nothing here could be paid by API and a switch would promise what does not happen. Flip
// API_SWITCH_READY to true in the change that connects background writing to lib/guard. OJ_API_SWITCH=1 shows it
// earlier, for trying the screens (tests, screenshots).
export const API_SWITCH_READY = false;

/** Read on the server (the profile page passes it down). */
export const apiSwitchLive = () => API_SWITCH_READY || process.env.OJ_API_SWITCH === "1";

// What the AI record and the stop button may say they cover. Today the guard sees what the user's AI does from a chat
// (through oj.mjs: reading the profile, changing the profile and facts, handing in a resume, adding a job, recording an
// application's progress) and the hand-over of a job to the extension. Background writing and the email check are not
// started by this app yet, and the extension's field-by-field filling is not logged. Until all three go through lib/guard
// the screens say only the first part (guard-text.ts: logIntro, logEmpty, profileLogLine, stoppedRest, logChipShown).
// Flip to true in the change that connects the last of them; the longer wording is already written.
export const BACKGROUND_AI_GUARDED = false;

// The daily email check goes through lib/guard: each run is in the AI record, "Stop all AI" ends it and keeps it from
// starting, and it runs on a subscription only (a pay-per-use login is refused, reason "api_login"). So the record, the
// stop button and the red bar name it next to the chat and the extension, and the record has an "Email" filter.
// Background writing and the extension's field-by-field filling still wait behind BACKGROUND_AI_GUARDED.
export const MAIL_GUARDED = true;

// Whether "What AI is doing" (AiStop: the "N running" count and its list) is on the pages. Not yet: it waits for the header
// change. Until then no sentence may send the user to it (guard-text.ts: stopTitle, resumedText); flip to true in the change
// that puts <AiStop /> in the header and the old words come back.
export const RUNNING_LIST_MOUNTED = false;
