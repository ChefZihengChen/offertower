#!/usr/bin/env node
// Skills are written once, in .agents/skills/ (Codex and Antigravity read them there), and copied to .claude/skills/
// for Claude Code. Run after changing a skill: node tools/sync-skills.mjs   (--check: only report a difference)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, ".agents", "skills");
const DST = path.join(ROOT, ".claude", "skills");
const check = process.argv.includes("--check");

const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String)
  .filter((f) => fs.statSync(path.join(dir, f)).isFile()).sort() : []);
const want = files(SRC), have = files(DST);
const diff = [...new Set([...want, ...have])].filter((f) => !want.includes(f) || !have.includes(f)
  || !fs.readFileSync(path.join(SRC, f)).equals(fs.readFileSync(path.join(DST, f))));
if (check) {
  if (diff.length) { console.error(`.claude/skills differs from .agents/skills: ${diff.join(", ")}\nRun: node tools/sync-skills.mjs`); process.exit(1); }
  console.log("skills in sync");
  process.exit(0);
}
fs.rmSync(DST, { recursive: true, force: true });
for (const f of want) {
  fs.mkdirSync(path.dirname(path.join(DST, f)), { recursive: true });
  fs.copyFileSync(path.join(SRC, f), path.join(DST, f));
}
console.log(`copied ${want.length} file(s) to .claude/skills`);
