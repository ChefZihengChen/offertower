// Test-side only: loaded into a test server with NODE_OPTIONS=--require. Nothing leaves the computer: a request to any
// host other than this machine is written to the file named by OJ_TEST_NET_LOG and answered here. The hiring sites'
// form APIs get a small invented form; everything else gets a 404. No product code knows about this file.
const fs = require("node:fs");   // eslint-disable-line @typescript-eslint/no-require-imports -- a --require preload is CommonJS

const real = globalThis.fetch;
const log = process.env.OJ_TEST_NET_LOG;
const FORM = {
  title: "Data Analyst, New Grad",
  questions: [
    { label: "First Name", required: true, fields: [{ name: "first_name", type: "input_text" }] },
    { label: "Email", required: true, fields: [{ name: "email", type: "input_text" }] },
    { label: "Resume/CV", required: true, fields: [{ name: "resume", type: "input_file" }] },
    // a box that cannot be told to be about the user: the pack carries only the hint code for it
    { label: "Email (of your reference)", required: true, fields: [{ name: "question_8", type: "input_text" }] },
    // the company is written with a legal ending the job's company does not have ("Harbor Analytics A"): the standard sentence must still be answered
    { label: "Will you now or in the future require Harbor Analytics A, Inc. to commence an immigration case in order to employ you?", required: true,
      fields: [{ name: "question_7", type: "multi_value_single_select", values: [{ label: "Yes", value: 1 }, { label: "No", value: 0 }] }] },
  ],
  location_questions: [], compliance: [], demographic_questions: null, data_compliance: [],
};

// board "co8" also asks something no fixed rule answers: the user's AI writes it
const OPEN = { ...FORM, questions: [...FORM.questions, { label: "Describe a piece of analysis work you did.", required: true, fields: [{ name: "question_9", type: "textarea" }] }] };

// board "mem" asks the common questions the user's saved answers fill (answers-flow.test.mjs), and two that must never be taken for them
const yn = (name) => ({ name, type: "multi_value_single_select", values: [{ label: "Yes", value: 1 }, { label: "No", value: 0 }] });
const MEM = { ...FORM, questions: [
  ...FORM.questions.filter((q) => q.fields[0].name !== "question_8"),
  { label: "Are you willing to relocate?", required: true, fields: [yn("question_20")] },
  { label: "Are you willing to travel?", required: true, fields: [yn("question_21")] },
  { label: "Will you be returning to school after this internship?", required: true, fields: [yn("question_22")] },
  { label: "What is your earliest start date?", required: true, fields: [{ name: "question_23", type: "input_text" }] },
  { label: "Desired salary", required: true, fields: [{ name: "question_24", type: "input_text" }] },
  { label: "Will you now or in the future require visa sponsorship?", required: true, fields: [yn("question_25")] },
  { label: "Preferred work location", required: true, fields: [{ name: "question_26", type: "input_text" }] },
] };

// board "letter" has an optional place for a cover letter, a sponsorship question in words no rule knows, and "worked here before" (cover-flow.test.mjs)
const LETTER = { ...FORM, questions: [
  ...FORM.questions.filter((q) => !/question_[78]/.test(q.fields[0].name)),
  { label: "Cover Letter", required: false, fields: [{ name: "cover_letter", type: "input_file" }, { name: "cover_letter_text", type: "textarea" }] },
  { label: "Is company sponsorship necessary for you to take this job?", required: true, fields: [yn("question_30")] },
  { label: "Have you previously been employed by Letter Works or any of its subsidiaries?", required: true, fields: [yn("question_31")] },
] };
const BOARDS = { co8: OPEN, mem: MEM, letter: LETTER };

globalThis.fetch = async function offlineFetch(input, init) {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return real(input, init);
  const method = (init && init.method) || (typeof input === "object" && input.method) || "GET";
  if (log) fs.appendFileSync(log, `${method} ${url.href}\n`);
  // board "unreadable": a form that cannot be read (the 404 a closed or moved posting gives)
  if (url.hostname === "boards-api.greenhouse.io" && /\/v1\/boards\/(?!unreadable\/)[^/]+\/jobs\/\d+$/.test(url.pathname))
    return new Response(JSON.stringify(BOARDS[url.pathname.split("/")[3]] ?? FORM), { status: 200, headers: { "content-type": "application/json" } });
  return new Response("not found (offline test)", { status: 404 });
};
