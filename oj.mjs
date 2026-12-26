#!/usr/bin/env node
// oj: how your own AI (Claude Code, Codex, Antigravity) talks to the Open JobHunt web app running on this computer.
// Node's own modules only; nothing to install. It never opens the database: everything goes through the running app,
// which checks what is handed in (web/src/lib/agent.ts).
//
//   node oj.mjs doctor                    is the app running, what is missing, what to do next
//   node oj.mjs stop                      stop all AI at once (works with the web app closed). There is no command to turn AI
//                                         resumed: only the user can, with "Resume" on the web page
//   node oj.mjs stop card:12              stop only job 12's AI; `stop --only tailor|fill|mail|chat` stops one kind of action;
//                                         `stop card:12 --only fill` one kind for one job. The rest keeps working.
//   node oj.mjs profile get | set <file>  read / change the profile (JSON object of fields). `get` says only whether name,
//                                         email, phone, links, status and sponsorship are filled in; `profile get --reveal`
//                                         gives the values (use it only when the user asked you to check them; it is logged)
//                                         profile get shows apply_auth (how far the user allows: "fill" or "materials"); profile set with apply_auth or
//                                         apply_style is refused (code user_only): it has a command of its own
//   node oj.mjs profile auth <materials|fill>   the level the user picked in the chat. The first choice, and a lower level, are saved; a higher level than now
//                                         opens a small window on the user's screen, and only their own click on Allow saves it. No window or no click: nothing changes, and
//                                         `open` is the settings page where they can change it themselves
//                                         profile set: target_roles / target_places must be lists of values from `valid`; an empty list is refused
//                                         (code bad_values, reason empty_list) unless the same file says "clear": true (the user asked to clear it)
//                                         profile get lists in ask_user what only the user can answer on the web page (key and link), read-only the same way
//   node oj.mjs facts get | add <file>    read the facts (each has an id) / add facts ({ source, facts })
//   node oj.mjs facts edit <file>         put one fact right on what the user said: { source (their words), id, and any of statement, org, role, start, end, kind, category }.
//                                         kind may be "publication" (a paper, poster or patent) or "other" with a `category` of the user's own (at most 20 characters); `facts get` lists `categories`
//   node oj.mjs facts remove <file>       delete facts the user asked to have deleted: { source (their words), ids: [fact numbers] }
//   node oj.mjs prefs list                the user's two lists of how things are written: "resume" and "answers" (each item: n, id, text, version, who changed it),
//                                         what cannot be changed (`locked`), and `ready`: how many finished materials were written before (tell the user they can press "Tailor again")
//   node oj.mjs prefs add <file>          { area: "resume"|"answers", text (at most 200 characters), said (the user's own words, required) }
//   node oj.mjs prefs edit <file>         { area, n or id, text, version (from prefs list), said }; 422 changed (with the item as it is now) when it changed since you read it
//   node oj.mjs prefs remove <file>       { area, n or id, version, said }
//   node oj.mjs prefs reset <file>        { area, said }: that list back to the defaults. Each of these can be taken back in the AI log on the web page
//   node oj.mjs answers list              the user's saved answers to the questions every application form asks (expected salary, earliest start,
//                                         willing to relocate, ...): each kind with its answer or the default way (`default`), who set it, its version.
//                                         The salary's figures are shown only with `answers list --reveal` (logged on its own); a yes/no with a condition is not saved
//   node oj.mjs answers set <file>        { key, said (the user's own words, required), version (from answers list), and the answer: answer "Yes"/"No" or the user's
//                                         words; for key salary { mode: "default"|"fixed"|"self", min, max, period: "year"|"hour" } with the figures in `said` },
//                                         or the user's own rule { mode: "range", at: 0-100 (place in the posted range, 50 = median), adjust: percent, floor,
//                                         fallback: "self"|"fixed" (no range posted; "fixed" uses min, max), period }.
//                                         Never for sponsorship, work authorization, identity, a criminal record, relatives, a non-compete, signatures or voluntary questions
//   node oj.mjs answers remove <file>    { key, version, said }: that kind goes back to the default way. Each of these can be taken back in the AI log on the web page
//   node oj.mjs resume keep <file>        the old resume the user gave in the chat (first copied into .oj/): kept where one handed in on the web page is, so that the page
//                                         does not ask for it again. The answer names the file, and a text copy of it when one could be made
//   node oj.mjs interview next            what to ask next about the user's experience, and how to ask it. The web page asks from the same plan
//   node oj.mjs interview note <id> [actions,results,...] [done]   a question was answered and there was no fact in the answer. (With facts: `facts add` takes "interview" itself.)
//   node oj.mjs interview deep <id> [id]  the one or two experiences to ask about in depth (the ones that fit best what the user is looking for)
//   node oj.mjs interview skip <id>       the user has nothing more to say about one experience (or does not know): close it and go on to the next.
//                                         <id> is the plan's id (e1, p1, d1), a section (extras, education, skills, motivation) or all ("that's enough, write it"). Adds no fact.
//   node oj.mjs tasks                     every open task (each has "id" and "card", the job's number on the web page)
//   node oj.mjs task get <id>             everything one task needs; <id> is a task id, or card:<n> for job #n on the page
//   node oj.mjs task submit <id> <file>   hand in a result (same <id> forms); the app refuses what the facts do not back
//   node oj.mjs applied list              the jobs the user applied to ("jobs": each has "card", company, title, ATS, date, stage), and
//                                         "opened_not_applied": jobs they wanted and opened the apply page of but did not mark applied
//                                         ([{ card, company, title, opened_on }]). Ask once; a yes goes in with track submit
//                                         { card, to_stage: "applied", source: "ai_chat" } (dated the day they opened the page)
//   node oj.mjs track submit <file>       hand in stage news: a JSON list [{ card, to_stage, source: "ai_email"|"ai_chat", summary, ... }].
//                                         An email that confirms an application, or is about one not in the list: "company" (and "job_title") as the
//                                         email names them instead of "card"; the app finds the job, adds it, or asks the user on the page
//   node oj.mjs jobs add <file>           add a job the user pasted in the chat ({ company, title, url?, location?, jd_text })
//   node oj.mjs jobs import [file]        load the jobs pipeline/run.py found (default pipeline/out/jobs.v1.jsonl.gz)
//   node oj.mjs jobs pick <n>             the best n jobs (1-30) of the job library the extension can fill ("jobs"), the better ones that
//                                         need the user's own account ("needs_you"), and how many were sent today. n is what the
//                                         user said. Marks nothing as wanted
//   node oj.mjs want <id...>              mark jobs the user agreed to as "want" (ids from jobs pick: card:<n> or job:<key>, at most 30);
//                                         a task to tailor each is made
//   node oj.mjs unwant <card:n...>        take the mark back (the page's Undo) and close the task; a job already applied to stays
//   There is no command that submits an application: the user clicks Submit. Record "applied" only with track submit.
//
// Add --json for the raw answer. Exit codes: 0 done, 2 needs you or the user (the reasons are printed), 1 error.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// the stop marker: a plain file, so `stop` works with the web app closed (web/src/lib/guard/stopfile.mjs says what is in it)
import { defaultMailDir, KINDS, readStop, scopeCheck, writeItem, writeStop } from "./web/src/lib/guard/stopfile.mjs";
import { stopBody } from "./web/src/lib/guard/stop-texts.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEV = process.env.OJ_DATA_DIR ? path.resolve(process.env.OJ_DATA_DIR) : path.join(HERE, "web", ".devdata");
const args = process.argv.slice(2);
const asJson = args.includes("--json");
const pos = args.filter((a) => a !== "--json" && a !== "--force");   // --force meant "past the day's goal": there is no goal now, an old one is ignored

const HELP = `usage: node oj.mjs <command>
  doctor
  stop [card:n] [--only tailor|fill|mail|chat]
  profile get [--reveal] | profile set <file> | profile auth <materials|fill>
  facts get | facts add <file> | facts edit <file> | facts remove <file>
  prefs list | prefs add <file> | prefs edit <file> | prefs remove <file> | prefs reset <file>
  answers list [--reveal] | answers set <file> | answers remove <file>
  resume keep <file>
  interview next | interview note <id> [points] | interview deep <id> [id]
  interview skip <e1|p1|d1|extras|education|skills|motivation|all>
  tasks
  task get <id|card:n> | task submit <id|card:n> <file>
  applied list
  track submit <file>
  jobs add <file>
  jobs import [file]
  jobs pick <n>
  want <card:n|job:key>...
  unwant <card:n>...
<file>: a .json file inside this folder, or - to pipe the JSON in (node oj.mjs profile set - <<'EOF' ... EOF);
        .oj/answer.json is deleted once it is read
add --json for the raw answer`;

// `--help` / `-h` anywhere (or the word `help`): only the usage text, and nothing else runs. `node oj.mjs stop --help` must never stop anything,
// and no other command may read a file, write something or call the app because help was asked for.
if (args.includes("--help") || args.includes("-h") || args[0] === "help") { process.stdout.write(HELP + "\n"); process.exit(0); }

const NOT_RUNNING = {
  ok: false, code: "web_not_running",
  message: "The Open JobHunt web app is not running. In a terminal, in this folder, run: npm run dev  (then try again).",
  zh: "网页还没开。请在这个文件夹的终端里运行 npm run dev，再试一次。",
};

function out(body, code) {
  if (asJson) process.stdout.write(JSON.stringify(body, null, 2) + "\n");
  else {
    const { ok, ...rest } = body;
    if (ok === false) process.stdout.write(`NOT DONE (${rest.code ?? "error"})\n`);
    process.stdout.write(JSON.stringify(rest, null, 2) + "\n");
  }
  process.exit(code);
}

// The AI may run `node oj.mjs` without asking the user (.claude/settings.json, .codex/rules), so this command must not
// become a way to read other files on this computer: only a .json file of at most 2 MB is read, and when it does not
// hold JSON the answer never quotes what is in it (JSON.parse's own message does).
const MAX_FILE = 2 * 1024 * 1024;
// Only a file inside this project folder (the skills write to .oj/), never inside the app's own data folder; links are
// followed first, so one cannot lead outside. OJ_DATA_DIR is the tests' data folder: files there are allowed too.
function insideProject(real) {
  const within = (dir) => { try { const d = fs.realpathSync(dir); return real === d || real.startsWith(d + path.sep); } catch { return false; } };
  if (process.env.OJ_DATA_DIR && within(DEV)) return true;
  return within(HERE) && !within(path.join(HERE, "web", ".devdata"));
}

/** The JSON of a command: a file inside this folder, or `-`: what is piped in (a heredoc), so that one answer needs no file of its own. */
function readJson(file) {
  if (file === "-") {
    let text = "";
    try { text = process.stdin.isTTY ? "" : fs.readFileSync(0, "utf8"); } catch { /* nothing piped in */ }
    if (!text.trim() || Buffer.byteLength(text) > MAX_FILE) out({ ok: false, code: "bad_file", message: "Nothing was piped in (or more than 2 MB). With `-` the JSON comes on stdin: node oj.mjs profile set - --json <<'EOF' ... EOF" }, 2);
    try { return JSON.parse(text); } catch { out({ ok: false, code: "bad_file", message: "What was piped in is not valid JSON. Send one JSON object." }, 2); }
  }
  if (!file) out({ ok: false, code: "no_file", message: "Give the path of a JSON file." }, 2);
  if (!/\.json$/i.test(file)) out({ ok: false, code: "bad_file", message: "Give the path of a .json file (for example .oj/result.json)." }, 2);
  let text;
  try {
    const real = fs.realpathSync(path.resolve(file));
    if (!insideProject(real)) out({ ok: false, code: "bad_file", message: `${file} is outside this project folder. Write it under .oj/ (for example .oj/result.json).` }, 2);
    const st = fs.statSync(real);
    if (!st.isFile() || st.size > MAX_FILE) out({ ok: false, code: "bad_file", message: `${file} is not a file of at most 2 MB.` }, 2);
    text = fs.readFileSync(real, "utf8");
    // one answer with something personal in it (a name, a voluntary question): read once, and gone
    if (path.relative(fs.realpathSync(HERE), real) === path.join(".oj", "answer.json")) fs.rmSync(real, { force: true });
  } catch {
    out({ ok: false, code: "bad_file", message: `Cannot read ${file}.` }, 2);
  }
  try {
    return JSON.parse(text);
  } catch {
    out({ ok: false, code: "bad_file", message: `${file} does not hold valid JSON. Write it again as one JSON object.` }, 2);
  }
}

function where() {
  // the token goes only to this computer
  if (process.env.OJ_URL) {
    const u = process.env.OJ_URL.replace(/\/+$/, "");
    if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(u)) out({ ok: false, code: "bad_url", message: "OJ_URL must be http://127.0.0.1:<port>." }, 1);
    return u;
  }
  try {
    const u = fs.readFileSync(path.join(DEV, "agent-url"), "utf8").trim();
    if (/^http:\/\/127\.0\.0\.1:\d+$/.test(u)) return u;
  } catch { /* the app has never started */ }
  return "http://127.0.0.1:3000";
}

// the words are web/src/lib/guard/stop-texts.mjs, shared with the app and the hook: everything stopped, only the chat AI stopped, one job stopped
const STOPPED = stopBody("all");
const CARD_STOPPED = stopBody("job");
// is the chat AI stopped (the whole stop, or the chat kind)? doctor says so; `ai_stopped_scope` says which
const stoppedLevel = () => { const c = scopeCheck(readStop(DEV), "chat", null); return c.stopped ? c.level : null; };
const stoppedNow = () => stoppedLevel() !== null;
// the refusal that applies to this route now, from the marker: the whole stop, a kind-wide stop of chat, or this job's
function refusalFor(route) {
  const m = /^task\/card\/(\d+)/.exec(route);
  const c = scopeCheck(readStop(DEV), "chat", m ? Number(m[1]) : null);
  return !c.stopped ? null : stopBody(c.level);
}
// only the names are looked at, never the values: an AI tool that finds one of these bills by use instead of using the plan
const BILLING_VARS = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "CODEX_API_KEY"];

/** Which AI tool started this command, for the AI activity page: one of three fixed words, from the variables the tools set for the
 *  commands they run (only whether they are there; no value is read or sent). "" when none is. The tool's own word, not a proof. */
function clientName(env = process.env) {
  const has = (re) => Object.keys(env).some((k) => re.test(k) && !!env[k]);
  return env.CLAUDECODE ? "claude" : has(/^CODEX_(?:SANDBOX|THREAD_ID|CI)/) ? "codex" : has(/^ANTIGRAVITY_/) ? "antigravity" : "";
}

async function call(method, route, body, timeout = 150_000) {
  // stopped (the marker file, written by the web page's button or by `stop`): nothing but doctor goes to the app
  const refusal = route === "doctor" ? null : refusalFor(route);
  if (refusal) {
    // turned away here, on this computer; when the app is running it is told, so that its log has the row too (when it is closed, nothing is lost: this is the same refusal)
    try {
      const t = fs.readFileSync(path.join(DEV, "agent-token"), "utf8").trim();
      await fetch(`${where()}/api/agent/refused`, { method: "POST", headers: { "x-oj-token": t, "content-type": "application/json" },
        body: JSON.stringify({ method, route: route.split("?")[0], level: refusal.scope }), signal: AbortSignal.timeout(5000) });
    } catch { /* the app is closed or slow: the refusal stands */ }
    out(refusal, 2);
  }
  const notRunning = () => out(route === "doctor" ? { ...NOT_RUNNING, ai_stopped: stoppedNow() } : NOT_RUNNING, 1);
  let token = "";
  try { token = fs.readFileSync(path.join(DEV, "agent-token"), "utf8").trim(); } catch { notRunning(); }
  let res;
  try {
    res = await fetch(`${where()}/api/agent/${route}`, {
      method, headers: { "x-oj-token": token, ...(clientName() ? { "x-oj-client": clientName() } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout),
    });
  } catch {
    notRunning();
  }
  const data = await res.json().catch(() => ({ ok: false, code: "bad_answer", message: `HTTP ${res.status}` }));
  // the address the user opens: the app may run on another port than 3000
  if (res.ok && route === "doctor") {
    data.url = where();
    data.ai_stopped = stoppedNow();
    data.ai_stopped_scope = stoppedLevel();   // "all", "kind" (only the chat AI) or null
    // in the environment of the AI tool that runs this command (not the app's): yes or no, never the value
    data.billing_vars_in_environment = BILLING_VARS.some((k) => !!process.env[k]);
    if (data.billing_vars_in_environment) data.billing_note = "Your AI tool's environment holds a variable that makes it bill by use instead of your plan. Tell the user; do not print it.";
  }
  // the app's answer says which kind of stop it is (`scope`); an older answer without it is read from the marker
  if (res.status === 422 && data.code === "ai_stopped") out(stopBody(data.scope ?? stoppedLevel() ?? "all"), 2);
  if (res.status === 422 && data.code === "card_stopped") out(CARD_STOPPED, 2);
  // (also on a refusal that names a page: where the user makes the choice themselves)
  if (typeof data.see === "string" && data.see.startsWith("/")) data.open = where() + data.see;
  // where the user changes how far the app and the AI may go (only the user can)
  if (res.ok && route === "profile" && data.profile && data.profile.apply_auth !== undefined) data.apply_auth_url = where() + "/settings#apply-auth";
  // profile.ask_user: questions only the user can answer on the web page (today: an F-1 student's "is your CPT or OPT approved?"); the full link is where they do it
  if (res.ok && route === "profile" && data.profile && Array.isArray(data.profile.ask_user))
    for (const it of data.profile.ask_user) if (it && typeof it.url === "string" && it.url.startsWith("/")) it.open = where() + it.url;
  if (res.status === 403 && data.code === "no_token")
    out({ ok: false, code: "no_token", message: "The app refused the token. Restart it (npm run dev) and try again." }, 1);
  if (res.ok && route === "jobs/import" && !asJson) {
    const n = (k) => Number(data[k] ?? 0).toLocaleString("en-US");
    process.stdout.write(`导入完成：新增 ${n("imported")} 个岗位，更新 ${n("updated")} 个（其中已关闭 ${n("closed")} 个），清掉样例 ${n("samples_removed")} 个。打开 ${data.open ?? "/library"} 看。\n`);
    process.stdout.write(`Imported: ${n("imported")} new jobs, ${n("updated")} updated (${n("closed")} closed), ${n("samples_removed")} sample jobs removed. Open ${data.open ?? "/library"}.\n`);
    process.exit(0);
  }
  out(data, res.ok ? 0 : res.status === 422 || res.status === 404 ? 2 : 1);
}

const [cmd, sub, a, b] = pos;
// a task id (a number), or card:<n>: the number the web page shows for a job
const id = (v) => (/^\d+$/.test(v ?? "") ? v : /^card:\d+$/i.test(v ?? "") ? `card/${v.split(":")[1]}`
  : out({ ok: false, code: "no_id", message: "Give the task id (a number), or card:<n> with the job's number from the web page." }, 2));
switch (cmd === "stop" ? "stop" : `${cmd ?? ""} ${sub ?? ""}`.trim()) {
  case "doctor": await call("GET", "doctor"); break;
  case "stop": {
    // the marker first (this is what stops everything), then a note to the app if it is running, so that it kills its processes at once
    // `stop` = everything; `stop card:12` = that job's AI; `--only tailor|fill|mail|chat` = one kind; both together = one kind for one job
    const only = args.indexOf("--only");
    const kind = only >= 0 ? args[only + 1] : null;
    if (only >= 0 && !KINDS.includes(kind)) out({ ok: false, code: "bad_scope", message: `--only takes one of: ${KINDS.join(", ")}.` }, 2);
    const cardArg = args.slice(1).find((x) => /^card:/i.test(x));
    const card = cardArg ? (/^card:[1-9]\d{0,11}$/i.test(cardArg) ? Number(cardArg.split(":")[1]) : out({ ok: false, code: "bad_scope", message: "Give the job's number: card:<n>." }, 2)) : null;
    const scoped = kind !== null || card !== null;
    const opts = { mirrors: [defaultMailDir()], by: "ai" };
    const st = scoped ? writeItem(DEV, { kind, card }, true, opts) : writeStop(DEV, true, opts);
    let told = false;
    try {
      const token = fs.readFileSync(path.join(DEV, "agent-token"), "utf8").trim();
      const r = await fetch(`${where()}/api/agent/stop`, { method: "POST", headers: { "x-oj-token": token, "content-type": "application/json" }, body: JSON.stringify(scoped ? { kind, card } : {}), signal: AbortSignal.timeout(4000) });
      told = r.ok;
    } catch { /* the app is closed: the marker is enough, it reads it when it starts */ }
    const it = scoped ? st.items?.find((i) => i.kind === kind && i.card === card) : null;
    out({ ok: true, stopped: true, scope: { kind, card }, epoch: it ? it.epoch : st.epoch, app_told: told,
      note: scoped ? "Only that part of the AI is stopped; the rest goes on. Only the user can resume it, with \"Resume\" on the web page." : "All AI is stopped. Only the user can resume it, with \"Resume AI\" at the top of the web page.",
      zh: scoped ? "只停下了这一部分，其余照常。只有用户能在网页上点「恢复」。" : "所有 AI 已停下。只有用户能在网页页顶点「恢复 AI」。" }, 0);
    break;
  }
  case "profile get": await call("GET", args.includes("--reveal") ? "profile?reveal=1" : "profile"); break;
  case "profile set": await call("POST", "profile", readJson(a)); break;
  // how far the user lets the app go. More than now: the app opens a small window on the user's screen and waits for their own click
  case "profile auth": await call("POST", "profile/auth", { value: a ?? null }); break;
  case "facts get": await call("GET", "facts"); break;
  case "facts add": await call("POST", "facts", readJson(a)); break;
  case "facts edit": await call("POST", "facts/edit", readJson(a)); break;
  case "facts remove": await call("POST", "facts/remove", readJson(a)); break;
  case "prefs list": await call("GET", "prefs/list"); break;
  case "prefs add": case "prefs edit": case "prefs remove": case "prefs reset": await call("POST", `prefs/${sub}`, readJson(a)); break;
  case "answers list": await call("GET", args.includes("--reveal") ? "answers/list?reveal=1" : "answers/list"); break;
  case "answers set": case "answers remove": await call("POST", `answers/${sub}`, readJson(a)); break;
  case "interview next": await call("GET", "interview"); break;
  case "interview note": {
    const points = pos.slice(3).flatMap((x) => x.split(",")).map((x) => x.trim()).filter(Boolean);
    await call("POST", "interview/note", { item: a, id: a, covered: points.filter((x) => x !== "done"), ...(points.includes("done") ? { done: true } : {}) });
    break;
  }
  case "interview deep": await call("POST", "interview/deep", { ids: pos.slice(2) }); break;
  case "resume keep": {
    // the same rule as for every file here: only one inside this folder is read (the AI's own tool asks the user before it copies one in from elsewhere)
    let real = null;
    try { real = a ? fs.realpathSync(path.resolve(a)) : null; } catch { /* said below */ }
    if (!real || !insideProject(real) || !fs.statSync(real).isFile() || !/\.(pdf|docx|txt|md)$/i.test(real))
      out({ ok: false, code: "bad_file", message: "Copy the user's file into .oj/ first (cp \"<their path>\" .oj/from-chat.pdf), or write the text they pasted to .oj/from-chat.txt; then: node oj.mjs resume keep .oj/from-chat.pdf (.pdf, .docx, .txt or .md).", zh: "先把用户的文件复制进 .oj/（cp \"<路径>\" .oj/from-chat.pdf），贴的文字写进 .oj/from-chat.txt，再运行 node oj.mjs resume keep .oj/from-chat.pdf。" }, 2);
    if (fs.statSync(real).size > 5 * 1024 * 1024) out({ ok: false, code: "too_big", message: "The file is over 5 MB.", zh: "文件超过 5 MB。" }, 2);
    await call("POST", "resume/keep", { name: path.basename(real), data: fs.readFileSync(real).toString("base64") });
    break;
  }
  case "interview skip":
    // (only a missing one is said here; a wrong one goes to the app, which answers with the ones that are open)
    if (!String(a ?? "").trim())
      out({ ok: false, code: "bad_item", message: "Say which one: node oj.mjs interview skip e1 (the ids are in `interview next`; or a section: extras, education, skills, motivation; or all).", zh: "要说明跳过哪一段：node oj.mjs interview skip e1（编号在 interview next 里）。" }, 2);
    await call("POST", "interview/skip", { item: a });
    break;
  case "tasks": await call("GET", "tasks"); break;
  case "applied list": await call("GET", "applied/list"); break;
  case "track submit": await call("POST", "track/submit", readJson(a)); break;
  default:
    if (cmd === "task" && sub === "get") await call("GET", `task/${id(a)}`);
    else if (cmd === "task" && sub === "submit") await call("POST", `task/${id(a)}`, readJson(b));
    else if (cmd === "jobs" && sub === "add") await call("POST", "jobs/add", readJson(a));
    else if (cmd === "jobs" && sub === "pick") {
      if (!/^\d{1,2}$/.test(a ?? "") || Number(a) < 1 || Number(a) > 30)
        out({ ok: false, code: "bad_n", message: "Give a whole number from 1 to 30: node oj.mjs jobs pick 5" }, 2);
      await call("GET", `jobs/pick/${Number(a)}`);
    }
    else if (cmd === "want" || cmd === "unwant") {
      // ids only (card:<n>, job:<key>): nothing here reads a file, and the shapes are checked again by the app
      const ids = pos.slice(1);
      const okId = cmd === "want" ? (v) => /^card:\d{1,12}$/i.test(v) || /^job:[A-Za-z0-9._:/-]{3,300}$/.test(v) : (v) => /^card:\d{1,12}$/i.test(v);
      if (!ids.length || ids.length > 30 || !ids.every(okId))
        out({ ok: false, code: "bad_ids", message: cmd === "want" ? "Give 1 to 30 ids: card:<n> or job:<job_key>, as jobs pick shows them." : "Give 1 to 30 ids: card:<n>." }, 2);
      await call("POST", cmd, { ids });
    }
    else if (cmd === "jobs" && sub === "import") {
      // only a path relative to this folder goes to the app; the app reads the file itself
      const file = path.relative(HERE, path.resolve(a ?? path.join(HERE, "pipeline", "out", "jobs.v1.jsonl.gz")));
      if (!a && !fs.existsSync(path.join(HERE, file)))
        out({ ok: false, code: "no_file", message: "No jobs file yet. Run python3 pipeline/run.py first (try --limit 300 the first time).", zh: "还没有岗位文件。先运行 python3 pipeline/run.py（第一次可以加 --limit 300）。" }, 2);
      await call("POST", "jobs/import", { file }, 900_000);
    }
    else { process.stdout.write(HELP + "\n"); process.exit(cmd ? 1 : 0); }
}
