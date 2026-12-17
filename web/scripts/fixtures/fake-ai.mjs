// A stand-in for the user's AI tool in scripts/tailor-run.test.mjs: it answers from a script and never goes anywhere.
// Started by a small shell file as: node fake-ai.mjs <folder> <claude|codex> <the arguments the app gave>.
//
// <folder>/scenario.json: { writer, fixer, reviewer: [what to do on the 1st, 2nd ... call; the last one repeats],
//                           source: what the first event says about who pays (absent: "none"; null: the field is missing),
//                           login: what `codex login status` prints }
// <folder>/calls.jsonl: one line per call, with everything the app gave it: the test reads it.
// What it can do: ok, invent (a number no fact has), employer (a job the user never had), notjson, more (a reviewer that
// refuses the first line), hold (wait until <folder>/go is there), escape (hold, from outside the process group), tool
// (reach for a tool), exec (Codex: its own switched-off "exec"), quota, signed_out, noinit.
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
const role = args[0] === "login" ? "login" : system.startsWith("You review") ? "reviewer" : data.fix_these ? "fixer" : "writer";

const lines = fs.existsSync(at("calls.jsonl")) ? fs.readFileSync(at("calls.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const before = lines.filter((l) => l.role === role && l.round === scenario.round).length;
const plan = scenario[role] ?? ["ok"];
const what = late ? "ok" : plan[Math.min(before, plan.length - 1)];
const log = (more = {}) => fs.appendFileSync(at("calls.jsonl"), `${JSON.stringify({ tool, role, what, round: scenario.round, pid: process.pid, args, system, input, cwd: process.cwd(), files: fs.readdirSync(process.cwd()),
  env: process.env, at: Date.now(), ...more })}\n`);

const answer = (text) => {
  if (tool === "claude") {
    say({ type: "assistant", message: { content: [{ type: "text", text: "(a first piece)" }] } });
    say({ type: "result", subtype: "success", is_error: false, result: text });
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
  return { resume, keywords: [], gaps: ["a note"], why_company: { answer: `I want to do this kind of work. ${some.content.statement}`, fact_ids: [some.id] },
    why_role: { answer: `This role fits what I did. ${some.content.statement}`, fact_ids: [some.id] },
    answers: (task.questions ?? []).map((x) => ({ id: x.id, answer: "", fact_ids: [], about: "unsure" })), english: [],
    // a writer that says its own work is fine: the app must not take its word
    review: [{ where: "all", text: "everything", verdict: "ok", why: "the writer says so itself" }] };
}

let grandchild = null;
if (what === "hold") grandchild = spawn("/bin/sleep", ["300"], { stdio: "ignore" }).pid;
if (!late) log(grandchild ? { grandchild } : {});   // before the first word: the app may stop it right after that
if (!late) {
  if (tool === "claude" && what !== "noinit") say({ type: "system", subtype: "init", tools: [], ...(scenario.source === null ? {} : { apiKeySource: scenario.source ?? "none" }) });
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

if (role === "reviewer") {
  answer(JSON.stringify({ review: data.lines.map((l) => ({ n: l.n, verdict: what === "more" && l.n === 0 ? "more" : "ok", why: what === "more" && l.n === 0 ? "names more than the fact" : "says only the fact" })) }));
} else answer(what === "notjson" ? "I am sorry, here is some prose." : `Here it is:\n\`\`\`json\n${JSON.stringify(draft())}\n\`\`\``);
if (late) fs.writeFileSync(at("late-done"), "1");
