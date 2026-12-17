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

globalThis.fetch = async function offlineFetch(input, init) {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return real(input, init);
  const method = (init && init.method) || (typeof input === "object" && input.method) || "GET";
  if (log) fs.appendFileSync(log, `${method} ${url.href}\n`);
  // board "unreadable": a form that cannot be read (the 404 a closed or moved posting gives)
  if (url.hostname === "boards-api.greenhouse.io" && /\/v1\/boards\/(?!unreadable\/)[^/]+\/jobs\/\d+$/.test(url.pathname))
    return new Response(JSON.stringify(url.pathname.includes("/boards/co8/") ? OPEN : FORM), { status: 200, headers: { "content-type": "application/json" } });
  return new Response("not found (offline test)", { status: 404 });
};
