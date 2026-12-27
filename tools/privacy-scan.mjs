#!/usr/bin/env node
// Privacy scan: looks through every file git tracks (and the author lines of the commits) for things that
// must never be published: a real person's email, phone or LinkedIn, a home folder path, an API key, the
// local database folder, a filled-in .env file. Node's own modules only.
//
//   node tools/privacy-scan.mjs            scan, exit 1 if anything is found
//   node tools/privacy-scan.mjs --json     the same, as JSON
//
// Your own name, school, old employer and similar go in extra patterns that are never committed:
//   - the file .privacy-patterns.local in the repo root (ignored by git), and/or
//   - the environment variable OJ_PRIVACY_PATTERNS (in CI: a repository secret of that name).
// One regular expression per line, matched without case; empty lines and lines starting with # are skipped.
// A hit on an extra pattern prints only the file and line, never the pattern or the matched text, so a CI
// log does not repeat what it is protecting.
//
// A line that holds a deliberate fake value can carry the marker "privacy-scan: allow" to skip the generic rules
// (private patterns still apply).
//
// With OJ_REQUIRED_IDENTITY="Name <email>" set (CI sets it), every commit's author and committer must be exactly
// that identity or one of the known bots (Dependabot, GitHub Actions; GitHub itself only as the committer of a bot's
// commit). This catches a merge made on github.com or a commit made with the wrong git identity.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

// Fake values that are fine to publish.
const SAFE_EMAIL_DOMAIN = /(^|\.)(example\.(com|org|net|edu)|local|test|invalid|localhost|users\.noreply\.github\.com)$/i;
const SAFE_EMAIL_LOCAL = /^(noreply|no-reply)$/i;
// GitHub's own address in the "Signed-off-by: dependabot[bot] <support@github.com>" line of every Dependabot commit
const SAFE_EMAILS = new Set(["support@github.com"]);
const SAFE_LINKEDIN = /^(example|sample|x|your-name|yourname|username|me)$/i;
const SAFE_HOME = /^(user|username|you|yourname|your-name|name|me|runner|node|example|\$USER|<[^>]+>)$/i;

// Paths that must never be tracked, whatever they contain.
export const FORBIDDEN_PATHS = [
  { re: /(^|\/)\.devdata(\/|$)/, why: "local database folder (.devdata)" },
  { re: /(^|\/)\.env(?![^/]*\.example$)(\.[^/]*)?$/, why: "env file with real settings (only .env*.example may be committed)" },
  { re: /\.(sqlite3?|db)$/i, why: "database file" },
  { re: /(^|\/)CLAUDE\.local\.md$/, why: "personal agent notes (CLAUDE.local.md)" },
  { re: /(^|\/)\.claude\/settings\.local\.json$/, why: "personal agent settings" },
  { re: /(^|\/)(agent-token|test-account\.txt|outbox)(\/|$)/, why: "local secret or mail outbox" },
  { re: /(^|\/)\.privacy-patterns\.local$/, why: "the private pattern list itself" },
  { re: /(^|\/)(id_rsa|id_ed25519|id_ecdsa)(\.pub)?$|\.(pem|p12|pfx|key)$/i, why: "key file" },
  { re: /\.(pdf|docx?)$/i, why: "document file (could be a real resume)" },
];

// Content rules. `check` gets the regex match and returns true when it is a real problem.
export const RULES = [
  {
    id: "email",
    re: /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g,
    check: (m) => {
      const [local, domain] = m[0].split("@");
      return !SAFE_EMAIL_DOMAIN.test(domain) && !SAFE_EMAIL_LOCAL.test(local) && !SAFE_EMAILS.has(m[0].toLowerCase());
    },
    why: "email address that is not an example/test/noreply one",
  },
  {
    id: "phone",
    re: /(?<![\d.])(?:\+?1[-. ]?)?\(?([2-9]\d{2})\)?[-. ]?(\d{3})[-. ](\d{4})(?![\d.])/g,
    check: (m) => m[1] !== "555" && m[2] !== "555",
    why: "US phone number (use a 555 number for fakes)",
  },
  {
    id: "home-path",
    re: /(?:\/Users\/|\/home\/|[A-Za-z]:\\\\?Users\\\\?)([^/\\\s"'`)]+)/g,
    check: (m) => !SAFE_HOME.test(m[1]),
    why: "home folder path with a user name",
  },
  {
    id: "linkedin",
    re: /linkedin\.com\/in\/([A-Za-z0-9_-]+)/gi,
    check: (m) => !SAFE_LINKEDIN.test(m[1]),
    why: "LinkedIn profile that is not a placeholder",
  },
  {
    id: "repo-url",
    re: /github\.com\/[A-Za-z0-9_.-]+\/(?:offertower|open-job-hunt)\b/gi,
    check: () => true,
    why: "this repository's own URL (the owner name is personal)",
  },
  {
    id: "api-key",
    re: /\b(sk-ant-[A-Za-z0-9_-]{10,}|sk-(proj-)?[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AIza[0-9A-Za-z_-]{30,}|xox[abpr]-[A-Za-z0-9-]{10,}|glpat-[A-Za-z0-9_-]{20})/g,
    check: () => true,
    why: "API key or token",
  },
  {
    id: "private-key",
    re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
    check: () => true,
    why: "private key",
  },
];

const ALLOW_MARKER = "privacy-scan: allow";

const BOT_IDENTITIES = new Set([
  "dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>",
  "github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>",
]);
const GITHUB_COMMITTER = "GitHub <noreply@github.com>";

/** Problems with one commit's author/committer, given the required identity ("" = no requirement). */
export function identityProblems(author, committer, required) {
  if (!required) return [];
  const out = [];
  const authorIsBot = BOT_IDENTITIES.has(author);
  if (author !== required && !authorIsBot) out.push("author is not the project identity");
  const committerOk = committer === required || BOT_IDENTITIES.has(committer) || (authorIsBot && committer === GITHUB_COMMITTER);
  if (!committerOk) out.push("committer is not the project identity");
  return out;
}

export function loadExtraPatterns({ root = process.cwd(), env = process.env } = {}) {
  const lines = [];
  const file = join(root, ".privacy-patterns.local");
  if (existsSync(file)) lines.push(...readFileSync(file, "utf8").split(/\r?\n/));
  if (env.OJ_PRIVACY_PATTERNS) lines.push(...env.OJ_PRIVACY_PATTERNS.split(/\r?\n/));
  const out = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    try {
      out.push(new RegExp(line, "iu"));
    } catch {
      out.push(new RegExp(line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu"));
    }
  }
  return out;
}

// Logs can be read by others: show just enough to find the spot, not the value.
function redact(s) {
  return s[0] + "***" + ` (${s.length} chars)`;
}

// Scan one text. Returns findings without file names.
export function scanText(text, extra = []) {
  const found = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // the marker lets a deliberate fake value through the generic rules, never through the private patterns
    if (!line.includes(ALLOW_MARKER)) for (const rule of RULES) {
      rule.re.lastIndex = 0;
      for (const m of line.matchAll(rule.re)) {
        if (rule.check(m)) found.push({ line: i + 1, rule: rule.id, why: rule.why, sample: redact(m[0]) });
      }
    }
    extra.forEach((re, n) => {
      if (re.test(line)) found.push({ line: i + 1, rule: `extra#${n + 1}`, why: "matches a private pattern", sample: null });
    });
  }
  return found;
}

export function checkPath(path) {
  return FORBIDDEN_PATHS.filter((p) => p.re.test(path)).map((p) => p.why);
}

function readTracked(root, path) {
  const buf = readFileSync(join(root, path));
  if (path.endsWith(".gz")) {
    try {
      return gunzipSync(buf).toString("utf8");
    } catch {
      return null;
    }
  }
  if (buf.subarray(0, 8000).includes(0)) return null; // binary
  return buf.toString("utf8");
}

export function scanRepo(root = process.cwd(), env = process.env) {
  const extra = loadExtraPatterns({ root, env });
  const findings = [];
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: root }).toString("utf8").split("\0").filter(Boolean);
  for (const file of files) {
    for (const why of checkPath(file)) findings.push({ file, line: 0, rule: "path", why, sample: null });
    if (!existsSync(join(root, file))) continue;
    const text = readTracked(root, file);
    if (text == null) continue;
    for (const f of scanText(text, extra)) findings.push({ file, ...f });
  }
  // Commit messages are published too (GitHub shows a "Co-authored-by: Name <email>" trailer as a co-author), and so
  // is every line a commit ever added, even one a later commit removed: both get the same rules.
  const msgs = execFileSync("git", ["log", "--format=%x1e%H%x1f%B"], { cwd: root, maxBuffer: 1 << 28 }).toString("utf8");
  for (const rec of msgs.split("\x1e").filter(Boolean)) {
    const [sha, body = ""] = rec.split("\x1f");
    for (const f of scanText(body, extra)) findings.push({ file: `commit ${sha.slice(0, 7)} (message)`, ...f });
  }
  const hist = execFileSync("git", ["log", "-p", "--no-color", "--no-ext-diff", "--unified=0", "--format=%x1e%H"], { cwd: root, maxBuffer: 1 << 30 }).toString("utf8");
  const seen = new Set(findings.filter((f) => f.rule !== "path").map((f) => `${f.rule}|${f.sample}`));
  for (const rec of hist.split("\x1e").filter(Boolean)) {
    const nl = rec.indexOf("\n");
    const sha = rec.slice(0, nl);
    const added = rec.slice(nl + 1).split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1)).join("\n");
    for (const f of scanText(added, extra)) {
      // a value still in the files is already reported there; report what only the history holds, once
      const k = `${f.rule}|${f.sample}`;
      if (seen.has(k)) continue;
      seen.add(k);
      findings.push({ file: `commit ${sha.slice(0, 7)} (history)`, ...f, line: 0 });
    }
  }
  // Who wrote the commits: an author name or email is published with the code.
  const log = execFileSync("git", ["log", "--format=%H%x09%an <%ae>%x09%cn <%ce>"], { cwd: root }).toString("utf8");
  for (const row of log.split("\n").filter(Boolean)) {
    const [sha, author, committer] = row.split("\t");
    const where = `commit ${sha.slice(0, 7)} (author/committer)`;
    for (const who of new Set([author, committer])) {
      for (const f of scanText(who, extra)) findings.push({ file: where, ...f, line: 0 });
    }
    for (const why of identityProblems(author, committer, (env.OJ_REQUIRED_IDENTITY || "").trim())) {
      findings.push({ file: where, line: 0, rule: "identity", why, sample: null });
    }
  }
  return { files: files.length, extraPatterns: extra.length, findings };
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const json = process.argv.includes("--json");
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"]).toString().trim();
  const res = scanRepo(root);
  if (json) {
    console.log(JSON.stringify(res, null, 2));
  } else {
    console.log(`privacy scan: ${res.files} tracked files, ${res.extraPatterns} private pattern(s) loaded`);
    if (process.env.OJ_REQUIRED_IDENTITY) console.log(`  every commit must be by: ${process.env.OJ_REQUIRED_IDENTITY} (or a known bot)`);
    if (res.extraPatterns === 0) {
      console.log("  note: no private patterns (.privacy-patterns.local or OJ_PRIVACY_PATTERNS); only generic rules ran");
    }
    for (const f of res.findings) {
      const where = f.line ? `${f.file}:${f.line}` : f.file;
      console.log(`  ✗ ${where}  [${f.rule}] ${f.why}${f.sample ? `  (${f.sample})` : ""}`);
    }
    console.log(res.findings.length ? `FAILED: ${res.findings.length} finding(s)` : "OK: nothing found");
  }
  process.exit(res.findings.length ? 1 : 0);
}
