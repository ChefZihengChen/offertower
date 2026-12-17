// The stop marker: a small file, so that "stop" works without the database and without the web app.
// Plain Node, no imports from the project: `node oj.mjs stop` loads it, and the daily mail script (which runs outside
// this project) may copy it and read the same file. Format, version 1 (JSON, one object):
//
//   { "v": 1, "stopped": true, "epoch": 4, "at": "2026-12-16T09:30:00.000Z", "by": "web" }
//
//   by       "web" (the button) or "ai" (`node oj.mjs stop`); optional, "web" when missing.
//   stopped  true: no AI action may start or write. false: allowed again.
//   epoch    whole number; every stop adds one. A result produced under an older epoch is thrown away, so work that
//            was running when the user pressed stop cannot land afterwards, even after the user lets the AI go on.
//
// One part can be stopped on its own (docs/specs/AI底线.md 4.1, "分项停"): an optional list in the same file,
//
//   "items": [ { "kind": "fill"|null, "card": 12|null, "stopped": true, "epoch": 2, "at": "...", "resumedAt": "", "by": "web" } ]
//
//   kind     "tailor" | "fill" | "mail" | "chat": one kind of action; null = every kind
//   card     a job's number; null = every job.   (kind and card both null is the whole-stop above, never an item)
//   epoch    its own counter: +1 on each stop of that item, unchanged on resume (so a late result of that item alone is thrown away)
//   resumedAt  when the user last let it go on ("" never): a plug-in token issued before that moment is not good for this item
//
// A run of kind K for job C is stopped when the whole-stop is on, or the item (K, null), (null, C) or (K, C) is stopped.
// Resuming everything (stopped: false at the top) does not touch items. An item stays in the list when resumed (its epoch
// must keep counting).
//
// A file that is there but cannot be read as the above counts as stopped. A missing file means "never stopped".
// A reader that finds the file there and later finds it gone or `stopped: false` without the user having pressed
// resume on the web page should keep treating it as stopped (the web app does).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const STOP_FILE = "ai-stop.json";
export const KINDS = ["tailor", "fill", "mail", "chat"];
const MAX_ITEMS = 200;

const validItem = (x) => x && typeof x === "object" && (x.kind === null || KINDS.includes(x.kind)) && (x.card === null || (Number.isSafeInteger(x.card) && x.card > 0))
  && !(x.kind === null && x.card === null) && typeof x.stopped === "boolean" && Number.isSafeInteger(x.epoch) && x.epoch >= 0;
export const itemKey = (kind, card) => `${kind ?? "*"}|${card ?? "*"}`;

/** Is a run of `kind` for job `card` (either may be null) stopped? `issuedAt`: when a plug-in token was issued (ms), see resumedAt.
 *  Returns { stopped, code, sig } where code is "ai_stopped" (the whole stop, or a kind-wide one) or "card_stopped" (one job's),
 *  and sig is a string that changes when any stop that matters to this run is pressed again. */
export function scopeCheck(state, kind, card, issuedAt) {
  if (state.stopped) return { stopped: true, code: "ai_stopped", level: "all", sig: "all" };
  const items = state.items ?? [];
  const find = (k, c) => items.find((i) => i.kind === k && i.card === c);
  const mine = [kind ? find(kind, null) : undefined, card ? find(null, card) : undefined, kind && card ? find(kind, card) : undefined];
  let code = null;
  for (const i of mine) {
    if (!i) continue;
    // (compared by whole seconds, which is all an expiry-based token can tell: a token issued in the very second of the resume is new)
    const old = typeof issuedAt === "number" && i.resumedAt && Math.floor(Date.parse(i.resumedAt) / 1000) > Math.floor(issuedAt / 1000);
    if (i.stopped || old) code = i.card === null ? "ai_stopped" : (code === "ai_stopped" ? code : "card_stopped");
  }
  // `level` is what the user's AI is told (stop-texts.mjs): "all", "kind" (a kind-wide stop) or "job"; `code` is what programs read
  return { stopped: code !== null, code, level: code === "ai_stopped" ? "kind" : code === "card_stopped" ? "job" : null, sig: mine.map((i) => i?.epoch ?? 0).join(",") };
}

/** The folder the daily mail job runs in, when this computer has one (macOS only; docs/specs/每天自动看邮件.md). */
export function defaultMailDir(env = process.env) {
  if (env.OJ_MAIL_DIR) return path.resolve(env.OJ_MAIL_DIR);
  // a data folder chosen by hand (the tests', a second copy) is not the real one: the user's real mail folder is never written for it
  if (env.OJ_DATA_DIR) return null;
  if (process.platform !== "darwin") return null;
  return path.join(os.homedir(), "Library", "Application Support", "open-jobhunt", "mail");
}

/** Read a marker's text. Returns { stopped, epoch, at, broken }. Anything unreadable: stopped, broken. */
export function parseStop(text) {
  try {
    const o = JSON.parse(text);
    if (o && o.v === 1 && typeof o.stopped === "boolean" && Number.isSafeInteger(o.epoch) && o.epoch >= 0) {
      const raw = o.items === undefined ? [] : o.items;
      if (!Array.isArray(raw) || !raw.every(validItem)) return { stopped: true, epoch: 0, at: "", broken: true, items: [] };   // a list we cannot read: all stopped
      const items = raw.map((i) => ({ kind: i.kind, card: i.card, stopped: i.stopped, epoch: i.epoch, at: typeof i.at === "string" ? i.at : "",
        resumedAt: typeof i.resumedAt === "string" ? i.resumedAt : "", by: i.by === "ai" ? "ai" : "web" }));
      return { stopped: o.stopped, epoch: o.epoch, at: typeof o.at === "string" ? o.at : "", broken: false, by: o.by === "ai" ? "ai" : "web", items };
    }
  } catch { /* falls through */ }
  return { stopped: true, epoch: 0, at: "", broken: true, items: [] };
}

/** The marker in `dir`: no file = { stopped: false, epoch: 0 }; an unreadable one = stopped. */
export function readStop(dir) {
  const file = path.join(dir, STOP_FILE);
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) {
    if (e && e.code === "ENOENT") return { stopped: false, epoch: 0, at: "", broken: false, missing: true, items: [] };
    return { stopped: true, epoch: 0, at: "", broken: true, items: [] };
  }
  return parseStop(text);
}

function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** Put the marker in `dir`, and a copy in each of `mirrors` that exists already (never creates a mirror folder).
 *  Returns the state written. `epoch` for a stop is one more than the one on file; when the file cannot be read, the
 *  number of seconds since 1970, which is above any count made by +1. */
export function writeStop(dir, stopped, { mirrors = [], now = new Date(), floor = 0, by = "web" } = {}) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const cur = readStop(dir);
  // every stop moves the epoch, also one pressed while already stopped; resume leaves it where it is
  let epoch = cur.broken ? Math.floor(now.getTime() / 1000) : cur.epoch + (stopped ? 1 : 0);
  epoch = Math.max(epoch, floor);
  const items = cur.broken ? [] : cur.items ?? [];   // stopping or resuming everything leaves the single stops as they are
  const state = { v: 1, stopped, epoch, at: now.toISOString(), by: by === "ai" ? "ai" : "web", items };
  put(dir, state, mirrors);
  return { stopped, epoch, at: state.at, broken: false, by: state.by, items };
}

export const SKIP_FILE = "mail-skip.json";

/** "Skip this mail run": a one-line marker `{ v: 1, at }` beside the stop marker (and in each existing mirror folder).
 *  It is not a stop: nothing stays paused. */
export function writeSkip(dir, at, mirrors = []) {
  const text = JSON.stringify({ v: 1, at }) + "\n";
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeAtomic(path.join(dir, SKIP_FILE), text);
  for (const m of mirrors) {
    try { if (m && fs.statSync(m).isDirectory()) writeAtomic(path.join(m, SKIP_FILE), text); } catch { /* no mail folder */ }
  }
}

/** For the mail script: was "skip this run" pressed after this run began (`startedMs`, epoch milliseconds)? A run that begins
 *  later does not see an older marker as its own. Missing or unreadable marker: false. */
export function skipSince(dir, startedMs) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(dir, SKIP_FILE), "utf8"));
    const t = Date.parse(v?.at);
    return Number.isFinite(t) && t >= startedMs;
  } catch { return false; }
}

function put(dir, state, mirrors) {
  const text = JSON.stringify(state) + "\n";
  writeAtomic(path.join(dir, STOP_FILE), text);
  for (const m of mirrors) {
    try { if (m && fs.statSync(m).isDirectory()) writeAtomic(path.join(m, STOP_FILE), text); } catch { /* no mail folder: nothing to tell */ }
  }
}

/** Stop or resume one part: `kind` ("tailor" | "fill" | "mail" | "chat" | null) and `card` (a job's number | null), not both null.
 *  A stop adds one to that part's own epoch (never below `floor`); a resume keeps it and records when. The whole-stop fields stay
 *  as they are. Returns the whole marker; throws on a bad scope. */
export function writeItem(dir, { kind = null, card = null }, stopped, { mirrors = [], now = new Date(), floor = 0, by = "web" } = {}) {
  if (!(kind === null || KINDS.includes(kind)) || !(card === null || (Number.isSafeInteger(card) && card > 0)) || (kind === null && card === null)) throw new Error("bad_scope");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const cur = readStop(dir);
  if (cur.broken) return cur;   // nothing to write into: everything counts as stopped already
  const items = (cur.items ?? []).map((i) => ({ ...i }));
  let it = items.find((i) => i.kind === kind && i.card === card);
  if (!it) { it = { kind, card, stopped: false, epoch: 0, at: "", resumedAt: "", by: "web" }; items.push(it); }
  const at = now.toISOString();
  if (stopped) { it.epoch = Math.max(it.epoch + 1, floor); it.stopped = true; it.at = at; it.by = by === "ai" ? "ai" : "web"; }
  else { it.stopped = false; it.resumedAt = at; }
  while (items.length > MAX_ITEMS) { const k = items.findIndex((i) => !i.stopped); if (k < 0) break; items.splice(k, 1); }
  const state = { v: 1, stopped: cur.stopped, epoch: cur.epoch, at: cur.at, by: cur.by === "ai" ? "ai" : "web", items };
  put(dir, state, mirrors);
  return { ...state, broken: false };
}
