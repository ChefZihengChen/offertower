// The app never calls an AI service itself and asks for no key: the user's own AI works through `node oj.mjs`.
// This test keeps the old path from coming back: no source file may name a key, a key file, a spending cap, or the
// SDK of an AI service, and the SDK may not be a dependency.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SELF = fileURLToPath(import.meta.url);
const BANNED = [/ANTHROPIC_API_KEY/i, /API[ _-]?key/i, /AI_DAILY_BUDGET/i, /anthropic-ai\/sdk/i, /\.env\.local/i, /OPENAI_API/i];

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === "node_modules" || e.name.startsWith(".")) return [];
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : [p];
  });
}

// The only words let through, each in its own file: what is there to refuse a key. src/lib/ai-cli.ts reads who pays from Claude
// Code's first event and stops when it is not the user's subscription; the test of that names the keys that must not get through.
const REFUSING_KEYS = { "src/lib/ai-cli.ts": ["apiKeySource"], "scripts/fixtures/fake-ai.mjs": ["apiKeySource"],
  "scripts/tailor-run.test.mjs": ["apiKeySource", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"] };

test("no source or script file mentions an API key, a key file or the daily budget", () => {
  const hits = [];
  for (const dir of ["src", "scripts"]) {
    for (const f of files(path.join(WEB, dir))) {
      if (f === SELF || !/\.(ts|tsx|mjs|js|json|md|css)$/.test(f)) continue;
      const name = path.relative(WEB, f).split(path.sep).join("/");
      const text = (REFUSING_KEYS[name] ?? []).reduce((s, w) => s.replaceAll(w, ""), fs.readFileSync(f, "utf8"));
      for (const re of BANNED) if (re.test(text)) hits.push(`${path.relative(WEB, f)}: ${re}`);
    }
  }
  assert.deepEqual(hits, []);
});

test("the AI service SDK is not a dependency and the old client file is gone", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(WEB, "package.json"), "utf8"));
  assert.equal(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).some((n) => /anthropic|openai/i.test(n)), false);
  assert.equal(fs.existsSync(path.join(WEB, "src/lib/claude.ts")), false);
});
