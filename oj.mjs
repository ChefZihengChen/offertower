#!/usr/bin/env node
// oj: how your own AI (Claude Code, Codex, Antigravity) talks to the Open JobHunt web app running on this computer.
// Node's own modules only; nothing to install. It never opens the database: everything goes through the running app,
// which checks what is handed in (web/src/lib/agent.ts).
//
//   node oj.mjs doctor                    is the app running, what is missing, what to do next
//   node oj.mjs profile get | set <file>  read / change the profile (JSON object of fields)
//                                         profile get shows apply_auth (how far the user allows: "fill" or "materials") read-only; profile set
//                                         with apply_auth or apply_style is refused (code user_only): only the user changes it, on the web page
//                                         profile get also shows f1_work (F-1 students: is the CPT or OPT approved?), read-only the same way
//   node oj.mjs facts get | add <file>    read the facts (each has an id) / add facts ({ source, facts })
//   node oj.mjs interview next            what the profile still needs, experience by experience
//   node oj.mjs tasks                     every open task (each has "id" and "card", the job's number on the web page)
//   node oj.mjs task get <id>             everything one task needs; <id> is a task id, or card:<n> for job #n on the page
//   node oj.mjs task submit <id> <file>   hand in a result (same <id> forms); the app refuses what the facts do not back
//   node oj.mjs applied list              the jobs the user applied to ("jobs": each has "card", company, title, ATS, date, stage), and
//                                         "opened_not_applied": jobs they wanted and opened the apply page of but did not mark applied
//                                         ([{ card, company, title, opened_on }]). Ask once; a yes goes in with track submit
//                                         { card, to_stage: "applied", source: "ai_chat" } (dated the day they opened the page)
//   node oj.mjs track submit <file>       hand in stage news: a JSON list [{ card, to_stage, source: "ai_email"|"ai_chat", summary, ... }].
//                                         An email suggestion waits for the user to confirm on the web page; the AI cannot confirm
//   node oj.mjs jobs add <file>           add a job the user pasted in the chat ({ company, title, url?, location?, jd_text })
//   node oj.mjs jobs import [file]        load the jobs pipeline/run.py found (default pipeline/out/jobs.v1.jsonl.gz)
//   node oj.mjs jobs pick <n>             the best n jobs (1-30) the extension can fill ("jobs"), the better ones that need the
//                                         user's own account ("needs_you"), the day's goal and what is left. Marks nothing as wanted;
//                                         if today's job list is not made yet it is made now, as opening the Today page does
//   node oj.mjs want <id...> [--force]    mark jobs the user agreed to as "want" (ids from jobs pick: card:<n> or job:<key>, at most 30);
//                                         a task to tailor each is made. At the day's goal it refuses: --force only when the user
//                                         said in the chat that they want more than the goal
//   node oj.mjs unwant <card:n...>        take the mark back (the page's Undo) and close the task; a job already applied to stays
//   There is no command that submits an application: the user clicks Submit. Record "applied" only with track submit.
//
// Add --json for the raw answer. Exit codes: 0 done, 2 needs you or the user (the reasons are printed), 1 error.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEV = process.env.OJ_DATA_DIR ? path.resolve(process.env.OJ_DATA_DIR) : path.join(HERE, "web", ".devdata");
const args = process.argv.slice(2);
const asJson = args.includes("--json");
const force = args.includes("--force");
const pos = args.filter((a) => a !== "--json" && a !== "--force");

const HELP = `usage: node oj.mjs <command>
  doctor
  profile get | profile set <file>
  facts get | facts add <file>
  interview next
  tasks
  task get <id|card:n> | task submit <id|card:n> <file>
  applied list
  track submit <file>
  jobs add <file>
  jobs import [file]
  jobs pick <n>
  want <card:n|job:key>... [--force]
  unwant <card:n>...
add --json for the raw answer`;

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

function readJson(file) {
  if (!file) out({ ok: false, code: "no_file", message: "Give the path of a JSON file." }, 2);
  if (!/\.json$/i.test(file)) out({ ok: false, code: "bad_file", message: "Give the path of a .json file (for example .oj/result.json)." }, 2);
  let text;
  try {
    const real = fs.realpathSync(path.resolve(file));
    if (!insideProject(real)) out({ ok: false, code: "bad_file", message: `${file} is outside this project folder. Write it under .oj/ (for example .oj/result.json).` }, 2);
    const st = fs.statSync(real);
    if (!st.isFile() || st.size > MAX_FILE) out({ ok: false, code: "bad_file", message: `${file} is not a file of at most 2 MB.` }, 2);
    text = fs.readFileSync(real, "utf8");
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

async function call(method, route, body, timeout = 150_000) {
  let token = "";
  try { token = fs.readFileSync(path.join(DEV, "agent-token"), "utf8").trim(); } catch { out(NOT_RUNNING, 1); }
  let res;
  try {
    res = await fetch(`${where()}/api/agent/${route}`, {
      method, headers: { "x-oj-token": token, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout),
    });
  } catch {
    out(NOT_RUNNING, 1);
  }
  const data = await res.json().catch(() => ({ ok: false, code: "bad_answer", message: `HTTP ${res.status}` }));
  // the address the user opens: the app may run on another port than 3000
  if (res.ok && route === "doctor") data.url = where();
  if (typeof data.see === "string" && data.see.startsWith("/")) data.open = where() + data.see;
  // where the user changes how far the app and the AI may go (only the user can)
  if (res.ok && route === "profile" && data.profile && data.profile.apply_auth !== undefined) data.apply_auth_url = where() + "/profile#apply-auth";
  // an F-1 student's "is your CPT or OPT approved?" is the user's alone to answer (read-only here); the link is where they do it
  if (res.ok && route === "profile" && data.profile && data.profile.f1_work !== undefined) data.f1_work_url = where() + "/profile#f1-work";
  if (res.status === 403 && data.code === "no_token")
    out({ ok: false, code: "no_token", message: "The app refused the token. Restart it (npm run dev) and try again." }, 1);
  if (res.ok && route === "jobs/import" && !asJson) {
    const n = (k) => Number(data[k] ?? 0).toLocaleString("en-US");
    process.stdout.write(`导入完成：新增 ${n("imported")} 个岗位，更新 ${n("updated")} 个（其中已关闭 ${n("closed")} 个），清掉样例 ${n("samples_removed")} 个。打开 ${data.open ?? "/today"} 看。\n`);
    process.stdout.write(`Imported: ${n("imported")} new jobs, ${n("updated")} updated (${n("closed")} closed), ${n("samples_removed")} sample jobs removed. Open ${data.open ?? "/today"}.\n`);
    process.exit(0);
  }
  out(data, res.ok ? 0 : res.status === 422 || res.status === 404 ? 2 : 1);
}

const [cmd, sub, a, b] = pos;
// a task id (a number), or card:<n>: the number the web page shows for a job
const id = (v) => (/^\d+$/.test(v ?? "") ? v : /^card:\d+$/i.test(v ?? "") ? `card/${v.split(":")[1]}`
  : out({ ok: false, code: "no_id", message: "Give the task id (a number), or card:<n> with the job's number from the web page." }, 2));
switch (`${cmd ?? ""} ${sub ?? ""}`.trim()) {
  case "doctor": await call("GET", "doctor"); break;
  case "profile get": await call("GET", "profile"); break;
  case "profile set": await call("POST", "profile", readJson(a)); break;
  case "facts get": await call("GET", "facts"); break;
  case "facts add": await call("POST", "facts", readJson(a)); break;
  case "interview next": await call("GET", "interview"); break;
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
      if (cmd === "unwant" && force) out({ ok: false, code: "bad_args", message: "unwant has no --force." }, 2);
      await call("POST", cmd, cmd === "want" ? { ids, force } : { ids });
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
