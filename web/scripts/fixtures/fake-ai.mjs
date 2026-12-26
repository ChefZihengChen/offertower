// A stand-in for the user's AI tool in scripts/tailor-run.test.mjs: it answers from a script and never goes anywhere.
// Started by a small shell file as: node fake-ai.mjs <folder> <claude|codex> <the arguments the app gave>.
//
// <folder>/scenario.json: { writer, fixer, reviewer: [what to do on the 1st, 2nd ... call; the last one repeats],
//                           source: what the first event says about who pays (absent: "none"; null: the field is missing),
//                           login: what `codex login status` prints,
//                           sorted: what the call that only names what a question asks says of each; letter: the cover letter's words (null: left out),
//                           model, usage: what Claude Code says of its model (first event) and of the tokens (the result; absent: nothing is said),
//                           refuse: words the reviewer refuses a line for, unless the facts it was given with the line have them,
//                           lines: what the writer ("extra") adds to its draft: { bullet, heading, publication, english, keyword, gap, title,
//                           location, degreeEnd, answer, choice, cite: the fact the added lines cite } }
// <folder>/calls.jsonl: one line per call, with everything the app gave it: the test reads it.
// What it can do: ok, invent (a number no fact has), employer (a job the user never had), notjson, more (a reviewer that
// refuses the first line), misquote (the recorder: words that are not the user's), hold (wait until <folder>/go is there), escape (hold, from outside the process group), tool
// (reach for a tool), exec (Codex: its own switched-off "exec"), nomodel (the model named is not on this account; fine when none is named), quota, signed_out, noinit, broken (it fails with no reason the
// app knows), extra (the draft with scenario.lines in it), same (the fixer: the draft back as it was; scenario.same: so after "hold" too).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { plainResume } from "../../src/lib/resume.ts";

const [, , dir, tool, ...args] = process.argv;
const at = (f) => path.join(dir, f);
const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A copy of itself that has left the app's process group: it outlives a kill of the group and answers late, on the same pipe.
const late = process.env.FAKE_LATE === "1";

let stdin = "";
if (!late) for await (const d of process.stdin) stdin += d;
else stdin = fs.readFileSync(at("late-input"), "utf8");
const scenario = JSON.parse(fs.readFileSync(at("scenario.json"), "utf8"));
const system = tool === "claude" ? args[args.indexOf("--system-prompt") + 1] ?? "" : stdin.split("\n\nThe task, as data:\n")[0];
const input = tool === "claude" ? stdin : stdin.split("\n\nThe task, as data:\n")[1] ?? "";
let data = {};
try { data = JSON.parse(input); } catch { /* login status has no input */ }
const role = args[0] === "login" ? "login" : system.startsWith("You read a person's old resume") ? "reader" : system.startsWith("You prepare the questions") ? "asker" : system.startsWith("A person answered questions") ? "recorder" : system.startsWith("You review") ? "reviewer" : system.startsWith("You sort questions") ? "sorter" : data.fix_these ? "fixer" : "writer";

// whole lines only: another stand-in may be writing its line right now
const lines = fs.existsSync(at("calls.jsonl")) ? fs.readFileSync(at("calls.jsonl"), "utf8").split("\n").slice(0, -1).filter(Boolean).map((l) => JSON.parse(l)) : [];
const before = lines.filter((l) => l.role === role && l.round === scenario.round).length;
const plan = scenario[role] ?? ["ok"];
const what = late ? "ok" : plan[Math.min(before, plan.length - 1)];
const log = (more = {}) => fs.appendFileSync(at("calls.jsonl"), `${JSON.stringify({ tool, role, what, round: scenario.round, pid: process.pid, args, system, input, cwd: process.cwd(), files: fs.readdirSync(process.cwd()),
  env: process.env, at: Date.now(), ...more })}\n`);

const answer = (text) => {
  if (tool === "claude") {
    say({ type: "assistant", message: { content: [{ type: "text", text: "(a first piece)" }] } });
    say({ type: "result", subtype: "success", is_error: false, result: text, ...(scenario.usage ? { usage: scenario.usage } : {}) });
  } else {
    say({ type: "item.completed", item: { type: "reasoning", text: "thinking" } });
    say({ type: "item.completed", item: { type: "agent_message", text } });
    say({ type: "turn.completed", usage: {} });
  }
};
const broke = (text) => {
  if (tool === "claude") say({ type: "result", subtype: "success", is_error: true, result: text });
  else { say({ type: "error", message: text }); say({ type: "turn.failed", error: { message: text } }); }
  process.exit(1);
};

if (role === "login") {
  log();
  console.error(scenario.login ?? "Logged in using ChatGPT");
  process.exit(/^Logged in/.test(scenario.login ?? "Logged in") ? 0 : 1);
}

function draft() {
  const task = data.task ?? data;
  if (data.your_draft?.resume && (what === "same" || scenario.same)) return data.your_draft;
  if (data.your_draft?.resume && what === "ok") {
    // put right what was named: here, take what it invented out again
    const d = structuredClone(data.your_draft);
    for (const g of d.resume.experience) for (const b of g.bullets) b.text = b.text.replace(" Saved $2.4M a year.", "");
    d.resume.experience = d.resume.experience.filter((g) => g.org !== "Globex Corporation");
    return d;
  }
  const facts = task.facts.map(({ id, kind, ...content }) => ({ id, kind, section: content.org ?? null, source_turn: null, confirmed: true, content }));
  const resume = plainResume(facts);
  const some = facts.find((f) => f.kind === "accomplishment") ?? facts[0];
  const first = resume.experience.find((g) => g.bullets.length);
  // not a fact word for word, so that the reviewer has something to look at
  for (const g of resume.experience) for (const b of g.bullets) b.heading = "Reporting work";
  if (what === "invent") first.bullets[0].text += " Saved $2.4M a year.";
  if (what === "employer") resume.experience.push({ org: "Globex Corporation", title: "Senior Analyst", location: null, start: "Jan 2023", end: "Dec 2023", bullets: [{ heading: "", text: "Owned the pricing model.", fact_ids: [some.id] }] });
  const x = what === "extra" ? scenario.lines ?? {} : {};
  const cite = x.cite ?? some.id;
  if (x.instead) for (const g of resume.experience) g.bullets = g.bullets.filter((b) => !b.fact_ids.includes(cite));   // not beside the fact's own line
  if (x.bullet) first.bullets.push({ heading: "More", text: x.bullet, fact_ids: [cite] });
  if (x.heading) first.bullets.push({ heading: x.heading, text: "", fact_ids: [some.id] });
  if (x.publication) resume.publications = [{ text: x.publication, fact_ids: [cite] }];
  if (x.title) first.title = x.title;
  if (x.location) first.location = x.location;
  if (x.degreeEnd) resume.education[0].end = x.degreeEnd;
  const about = (q) => (q.options?.length ? x.choice : x.answer);
  return { resume, keywords: x.keyword ? [x.keyword] : [], gaps: [x.gap ?? "a note"], why_company: { answer: x.why ?? `I want to do this kind of work. ${some.content.statement}`, fact_ids: [some.id] },   // x.why: in Chinese, or with an aside in it
    why_role: x.role ? { answer: x.role, fact_ids: [cite] } : { answer: `This role fits what I did. ${some.content.statement}`, fact_ids: [some.id] },
    ...(task.cover_letter && scenario.letter !== null ? { cover_letter: { answer: scenario.letter ?? `I am applying for this job.\n\n${some.content.statement}\n\nI would like to talk about it.`, fact_ids: [some.id] } } : {}),
    answers: (task.questions ?? []).map((q) => (about(q) ? { id: q.id, answer: about(q), fact_ids: x.uncited ? [] : [cite], about: "work" } : { id: q.id, answer: "", fact_ids: [], about: "unsure" })),
    english: x.english ? [{ id: cite, en: x.english }] : [],
    // a writer that says its own work is fine: the app must not take its word
    review: [{ where: "all", text: "everything", verdict: "ok", why: "the writer says so itself" }] };
}

let grandchild = null;
if (what === "hold") grandchild = spawn("/bin/sleep", ["300"], { stdio: "ignore" }).pid;
if (!late) log(grandchild ? { grandchild } : {});   // before the first word: the app may stop it right after that
if (!late) {
  if (tool === "claude" && what !== "noinit") say({ type: "system", subtype: "init", tools: [], ...(scenario.model ? { model: scenario.model } : {}), ...(scenario.source === null ? {} : { apiKeySource: scenario.source ?? "none" }) });
  if (tool === "codex") { say({ type: "thread.started", thread_id: "t" }); say({ type: "turn.started" }); }
}

if (what === "escape") {
  fs.writeFileSync(at("late-input"), stdin);
  const c = spawn(process.execPath, process.argv.slice(1), { detached: true, stdio: ["ignore", "inherit", "ignore"], cwd: dir, env: { ...process.env, FAKE_LATE: "1" } });
  fs.writeFileSync(at("late-pid"), String(c.pid));
  await sleep(300_000);
}
if (late || what === "hold") while (!fs.existsSync(at("go"))) await sleep(50);
if (late) process.stdout.on("error", () => process.exit(0));   // nobody reads the pipe any more

if (what === "tool") {
  if (tool === "claude") say({ type: "assistant", message: { content: [{ type: "tool_use", id: "x", name: "Bash", input: { command: "true" } }] } });
  else say({ type: "item.started", item: { type: "command_execution", command: "true" } });
  await sleep(300_000);
}
if (what === "exec") say({ type: "item.completed", item: { type: "tool_call", tool: "exec", status: "failed" } });
if (what === "quota") broke("You've hit your usage limit. Your limit resets at 3pm.");
if (what === "signed_out") broke("Not logged in. Please run /login");
if (what === "broken") broke("stream disconnected");
if (what === "nomodel" && (tool === "claude" || args.includes("-m"))) broke("The 'a-model' model is not supported when using Codex with a ChatGPT account.");

// the onboarding page's own steps (src/lib/setup-run.ts): the resume line by line, three questions or one, each answer as one fact
const org = (l) => /\bat ([A-Z][\w ]+?)(?:,|$)/.exec(l)?.[1];
if (role === "reader" && (what === "ok" || what === "hold")) {
  let last = null;
  answer(JSON.stringify({ contact: { name: data.source.split("\n")[0], email: /\S+@\S+/.exec(data.source)?.[0] ?? null, phone: "+1 202 555 0199" }, facts: data.source.split("\n").slice(1).filter((l) => l.trim() && !l.includes("@")).map((l) => {
    const kind = /University/.test(l) ? "education" : /^- /.test(l) ? "accomplishment" : /^Skills/.test(l) ? "skill" : "experience";
    if (kind === "experience" || kind === "education") last = org(l) ?? l.split(",")[0];
    const m = /(\d{4}-\d{2}) to (\d{4}-\d{2})/.exec(l);
    return { kind, statement: l.replace(/^- /, ""), quote: l, org: kind === "skill" ? null : last, role: kind === "experience" ? l.split(" at ")[0] : kind === "education" ? "MS Data Science" : null, start: m?.[1] ?? null, end: m?.[2] ?? null, numbers: l.match(/\d+/g) ?? [] };
  }).concat({ kind: "award", statement: "Won a prize nobody mentioned", quote: "Won a prize nobody mentioned", org: null }) }));
} else if (role === "asker" && (what === "ok" || what === "hold")) {
  const deep = scenario.deep ?? data.experiences.slice(0, 2).map((e) => e.key);
  answer(JSON.stringify({ deep, experiences: data.experiences.map((e) => ({ key: e.key, questions: deep.includes(e.key) ? [{ points: ["actions", "tools"], ask: `问 ${e.name} 一` }, { points: ["results"], ask: `问 ${e.name} 二` }, { points: ["more", "challenge"], ask: `问 ${e.name} 三` }] : [{ points: ["actions", "results"], ask: `问 ${e.name}` }] })),
    skills: { ask: "这些哪个用过？", options: ["Tableau", "Power BI"] } }));
} else if (role === "recorder" && (what === "ok" || what === "hold" || what === "misquote")) {
  const about = typeof data.about === "string" ? data.about : null;
  answer(JSON.stringify({ facts: data.answers.map((a) => ({ kind: about === "skills" ? "skill" : about === "languages" ? "language" : about === "motivation" ? "other" : about ? "experience" : "accomplishment", ...(about === "motivation" ? { category: data.category } : {}), statement: a.answer, quote: what === "misquote" ? `${a.answer} (more or less)` : a.answer, org: about ? null : data.about.org })),
    ...(scenario.corrects ? { corrects: data.on_file.filter((f) => f.statement.includes(scenario.corrects.find)).map((f) => ({ id: f.id, statement: scenario.corrects.statement })) } : {}),
    ...(data.may_ask && scenario.more ? { more: { ask: scenario.more, points: ["results"] } } : {}) }));
} else if (role === "sorter") {
  answer(JSON.stringify({ questions: data.questions.map((q) => ({ id: q.id, ...(scenario.sorted ?? { kind: "unsure", when: "any" }) })) }));
} else if (role === "reviewer" && what !== "notjson") {
  const bad = (l) => (what === "more" && l.n === 0) || (scenario.refuse ?? []).some((w) => l.text.includes(w) && !JSON.stringify(l.facts).includes(w));
  answer(JSON.stringify({ review: data.lines.map((l) => ({ n: l.n, verdict: bad(l) ? "more" : "ok", why: bad(l) ? "names more than the fact" : "says only the fact" })) }));
} else answer(what === "notjson" ? "I am sorry, here is some prose." : `Here it is:\n\`\`\`json\n${JSON.stringify(draft())}\n\`\`\``);
if (late) fs.writeFileSync(at("late-done"), "1");
