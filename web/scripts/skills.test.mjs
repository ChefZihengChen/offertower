// The instructions for the user's own AI: skills are written in .agents/skills (Codex, Antigravity) and copied to
// .claude/skills (Claude Code); the two must match, and each file must stay under 24,000 bytes. The permission files
// let the AI run `node oj.mjs` and nothing more. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..", "..");
const LIMIT = 24000;
const SKILLS = ["oj-start", "oj-tailor", "oj-today", "oj-refresh", "oj-apply"];

test(".claude/skills is the same as .agents/skills", () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools", "sync-skills.mjs"), "--check"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("each skill has a name and a description, and stays under the size limit", () => {
  for (const s of SKILLS) {
    const f = path.join(ROOT, ".agents", "skills", s, "SKILL.md");
    const text = fs.readFileSync(f, "utf8");
    assert.ok(Buffer.byteLength(text) < LIMIT, `${s}: ${Buffer.byteLength(text)} bytes`);
    const head = text.match(/^---\n([\s\S]*?)\n---\n/);
    assert.ok(head, `${s}: front matter`);
    assert.match(head[1], new RegExp(`^name: ${s}$`, "m"));
    assert.match(head[1], /^description: .{40,}$/m);
    // the rule every skill repeats, for tools that may not read AGENTS.md
    assert.match(text, /不改 `web\/`、`db\/`、`shared\/`、`oj\.mjs`/, `${s}: the hands-off rule`);
  }
  for (const f of ["AGENTS.md", "CLAUDE.md"]) assert.ok(fs.statSync(path.join(ROOT, f)).size < LIMIT, f);
});

test("CLAUDE.md points to AGENTS.md, and every oj command the skills use exists", () => {
  assert.match(fs.readFileSync(path.join(ROOT, "CLAUDE.md"), "utf8"), /@AGENTS\.md/);
  const oj = fs.readFileSync(path.join(ROOT, "oj.mjs"), "utf8");
  const used = new Set();
  for (const s of SKILLS) {
    for (const m of fs.readFileSync(path.join(ROOT, ".agents", "skills", s, "SKILL.md"), "utf8").matchAll(/node oj\.mjs ([a-z]+(?: (?:get|set|add|next|submit))?)/g)) used.add(m[1]);
  }
  for (const c of used) assert.ok(oj.includes(`"${c}"`) || oj.includes(`sub === "${c.split(" ")[1]}"`), `oj.mjs knows "${c}"`);
});

test("oj-apply keeps its promises: ask once, never submit, never touch accounts or voluntary answers", () => {
  const text = fs.readFileSync(path.join(ROOT, ".agents", "skills", "oj-apply", "SKILL.md"), "utf8");
  for (const must of [/用户没说"好"之前，一个岗位也不标想投/, /绝不替用户提交申请/, /绝不替用户注册或登录/, /不碰验证码/, /你看不到、不问、不记/,
    /只有用户在对话里明确说要超过，才[^。]*`--force`/, /只有用户亲口说投了，才记/, /不编造的底线都不变/, /不给签证或法律意见/, /node oj\.mjs jobs pick N/, /node oj\.mjs want /,
    /照 `oj-tailor` 做/]) assert.match(text, must);
  // it works to the user's authorization, which only the user can change; no labels for kinds of people anywhere in the skills
  for (const must of [/apply_auth/, /`materials`/, /`fill`/, /user_only/, /profile#apply-auth/, /不提插件/]) assert.match(text, must);
  for (const s of SKILLS) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, ".agents", "skills", s, "SKILL.md"), "utf8"), /海投效率党|谨慎用户|甩手党|apply_style/, s);
  // no command that submits an application, and no made-up quota number
  assert.doesNotMatch(text, /node oj\.mjs (submit|apply)\b/);
  assert.doesNotMatch(text, /\d+\s*%|额度[^。\n]{0,6}\d+/);
  // the start page and the other skills point to it
  assert.match(fs.readFileSync(path.join(ROOT, "AGENTS.md"), "utf8"), /oj-apply/);
  assert.match(fs.readFileSync(path.join(ROOT, ".agents", "skills", "oj-today", "SKILL.md"), "utf8"), /oj-apply/);
});

test("the permission files allow node oj.mjs and keep the app's code off limits", () => {
  const claude = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude", "settings.json"), "utf8"));
  assert.ok(claude.permissions.allow.includes("Bash(node oj.mjs *)"));
  assert.ok(claude.permissions.allow.every((a) => a.startsWith("Bash(node oj.mjs")), "nothing else is allowed");
  for (const d of ["Edit(web/**)", "Edit(db/**)", "Edit(shared/**)", "Read(web/.devdata/**)"]) assert.ok(claude.permissions.deny.includes(d), d);
  const codex = fs.readFileSync(path.join(ROOT, ".codex", "rules", "oj.rules"), "utf8");
  assert.match(codex, /pattern = \["node", "oj\.mjs"\]/);
  assert.match(codex, /decision = "allow"/);
});
