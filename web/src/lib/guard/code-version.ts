// The version of the code this server runs, and whether the code on disk has changed since it started. Read straight from the
// files (.git included): no program is started. Anything that cannot be read means "cannot tell", never "changed".
// Plain functions: a test runs them with plain Node on a folder of its own (OJ_CODE_DIR).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** What the running website is made of: a change here needs a restart. Documents and tests do not. */
const WATCHED = ["web/src", "db", "shared", "web/package-lock.json", "oj.mjs"];
const LOCK = "web/package-lock.json";

export const codeRoot = () => process.env.OJ_CODE_DIR || path.join(process.cwd(), "..");

const read = (file: string): string | null => { try { return fs.readFileSync(file, "utf8"); } catch { return null; } };

/** The git folder of this checkout (`.git` is a file in a worktree) and the folder its branches live in. */
function gitDirs(root: string): { dir: string; common: string } | null {
  const dot = path.join(root, ".git");
  let dir = dot;
  try {
    if (fs.statSync(dot).isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(read(dot) ?? "");
      if (!m) return null;
      dir = path.resolve(root, m[1].trim());
    }
  } catch { return null; }
  const c = read(path.join(dir, "commondir"));
  return { dir, common: c ? path.resolve(dir, c.trim()) : dir };
}

const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
/** The commit checked out now; null without git or when it cannot be read. */
export function headSha(root = codeRoot()): string | null {
  const g = gitDirs(root);
  if (!g) return null;
  let v = read(path.join(g.dir, "HEAD"))?.trim();
  for (let i = 0; v && i < 5; i++) {
    if (SHA.test(v)) return v;
    const ref = /^ref:\s*(refs\/\S+)$/.exec(v)?.[1];
    if (!ref || ref.includes("..")) return null;
    v = (read(path.join(g.dir, ref)) ?? read(path.join(g.common, ref)))?.trim();
    if (!v) return new RegExp(`^([0-9a-f]{40,64}) ${ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m").exec(read(path.join(g.common, "packed-refs")) ?? "")?.[1] ?? null;
  }
  return null;
}

/** Every watched file, by its name from the root. A folder that is not there holds none; any other failure is thrown. */
function watchedFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    let st: fs.Stats;
    try { st = fs.statSync(path.join(root, rel)); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return; throw e; }
    if (st.isFile()) out.push(rel);
    else for (const name of fs.readdirSync(path.join(root, rel))) if (!name.startsWith(".") && name !== "node_modules") walk(`${rel}/${name}`);
  };
  for (const w of WATCHED) walk(w);
  return out.sort();
}

const blob = (data: Buffer, algo: string) => crypto.createHash(algo).update(`blob ${data.length}\0`).update(data).digest("hex");

/** A fingerprint of the content of what the website is made of; null when it cannot be read. */
export function fingerprint(root = codeRoot()): string | null {
  try {
    const all = crypto.createHash("sha1");
    for (const f of watchedFiles(root)) all.update(`${f}\0${blob(fs.readFileSync(path.join(root, f)), "sha1")}\n`);
    return all.digest("hex");
  } catch { return null; }
}

export const lockPrint = (root = codeRoot()): string | null => { const t = read(path.join(root, LOCK)); return t === null ? null : blob(Buffer.from(t), "sha1"); };

/** What git's index says each tracked file holds (versions 2 and 3); null for anything else. */
function indexed(file: string): Map<string, string> | null {
  let b: Buffer;
  try { b = fs.readFileSync(file); } catch { return null; }
  if (b.length < 12 || b.toString("latin1", 0, 4) !== "DIRC" || b.readUInt32BE(4) > 3) return null;
  const out = new Map<string, string>();
  let at = 12;
  for (let n = b.readUInt32BE(8); n > 0; n--) {
    if (at + 62 > b.length) return null;
    const flags = b.readUInt16BE(at + 60), name = at + 62 + (flags & 0x4000 ? 2 : 0), end = b.indexOf(0, name);
    if (end < 0) return null;
    out.set(b.toString("utf8", name, end), b.toString("hex", at + 40, at + 60));
    at += (end - at + 8) & ~7;   // padded with 1-8 zero bytes to a multiple of eight
  }
  return out;
}

/** Are there changes on this computer that no commit holds? null when it cannot be told. */
export function dirty(root = codeRoot()): boolean | null {
  const g = gitDirs(root);
  const index = g && indexed(path.join(g.dir, "index"));
  if (!index) return null;
  try {
    const here = watchedFiles(root);
    return here.some((f) => index.get(f) !== blob(fs.readFileSync(path.join(root, f)), "sha1"))
      || [...index.keys()].some((f) => WATCHED.some((w) => f === w || f.startsWith(`${w}/`)) && !path.basename(f).startsWith(".") && !here.includes(f));
  } catch { return null; }
}

/** "272e9f2", "272e9f2+" with changes of this computer's own, or without git the version of web/package.json ("0.1.0"). */
export function versionLabel(root = codeRoot()): string | null {
  const sha = headSha(root);
  if (sha) return sha.slice(0, 7) + (dirty(root) ? "+" : "");
  try {
    const v = String(JSON.parse(read(path.join(root, "web", "package.json")) ?? "").version ?? "");
    return /^[A-Za-z0-9._-]{1,30}$/.test(v) ? v : null;
  } catch { return null; }
}

/** What the user's AI is told while the website must be restarted (`node oj.mjs`, exit code 2): nothing was done, and what the user does. */
export const RESTART_MESSAGE = "Open JobHunt was updated while its website was running, so nothing was done (old and new code would be mixed). Ask the user to restart the website: in the terminal window where `npm run dev` runs, press Ctrl+C, then run `npm run dev` again (`npm install` first when the page says so). Then try again. Do not work around this.";
export const RESTART_MESSAGE_ZH = "网站开着的时候 Open JobHunt 更新了，所以这次什么都没做（新旧代码混在一起会出错）。请用户重启网站：在运行 npm run dev 的终端窗口按 Ctrl+C，再输入 npm run dev（网页上说要先 npm install 时先运行它）。重启后再试。不要绕开。";

type Started = { root: string; boot: string; head: string | null; print: string | null; lock: string | null; version: string | null; seen: number; need: { deps: boolean } | null };
const g = globalThis as typeof globalThis & { __code?: Started };
const FRESH_MS = 30_000;

/** What was running when this server started. Kept on globalThis: a reload of the dev server does not take it again. */
export function started(): Started {
  if (!g.__code) {
    const root = codeRoot();
    const head = headSha(root);
    g.__code = { root, boot: crypto.randomUUID().slice(0, 8), head, print: head ? fingerprint(root) : null, lock: lockPrint(root), version: versionLabel(root), seen: 0, need: null };
  }
  return g.__code;
}

/** Not looked at: `OJ_RESTART_CHECK=0` (someone changing the code, who commits while the dev server runs and knows to restart), and
 *  the tests' own servers (OJ_NEXT_DIST), which a commit made during a test run must not hold. */
const checkOff = () => process.env.OJ_RESTART_CHECK === "0" || !!process.env.OJ_NEXT_DIST;

/** Has Open JobHunt been updated since this server started (a new commit, and other content where the website is made)?
 *  Looked at afresh with `fresh`, else every 30 seconds. Once seen it stays until the restart. */
export function restartNeeded(fresh = false): { deps: boolean } | null {
  try {
    if (checkOff()) return null;
    const s = started();
    if (s.need || !s.head || !s.print) return s.need;
    if (!fresh && Date.now() - s.seen < FRESH_MS) return null;
    s.seen = Date.now();
    const head = headSha(s.root);
    if (!head || head === s.head) return null;
    const print = fingerprint(s.root);
    if (!print) return null;
    // a new commit that changed nothing the website is made of (documents): taken as the start, so it is not read through again
    if (print === s.print) { s.head = head; return null; }
    const lock = lockPrint(s.root);
    return (s.need = { deps: !!lock && !!s.lock && lock !== s.lock });
  } catch { return null; }
}
