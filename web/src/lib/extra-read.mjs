// The optional extra jobs: Stapply (https://www.stapply.ai) publishes the jobs of many career sites as public Parquet
// files. When the user switches it on, this program reads the few rows we need (the companies in
// pipeline/extra_sources.json) and writes pipeline/.work/extra/jobs.jsonl.gz + meta.json, which pipeline/run.py then
// merges with the jobs it read itself (docs: spec 大公司岗位, contracts A and B).
//
// It runs as its own Node process (lib/extra-read-main.mjs), never inside the web server. Plain JavaScript so the tests
// (web/scripts/extra-read.test.mjs, extra-flow.test.mjs) run the same code against a fake server.
//
// What it does NOT do: download a whole file (the biggest is 719 MB). It asks for byte ranges only (HTTP Range) and reads
// only the columns it needs, and for the job text only the page ranges of the rows that passed the title filter and
// that it does not hold already. Everything it reads is someone else's text: it is cut to length and written as data.
//
// Every failure is a result, never a crash: { status: "ok" | "offline" | "failed" | "stale", code, ... }.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { pipeline as pipe } from "node:stream/promises";
import { parquetMetadataAsync, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { streamJsonl } from "./jobs-import-core.mjs";

export const EXTRA_BASE = "https://storage.stapply.ai";
/** As honest as the pipeline's own (pipeline/common.py UA). */
export const EXTRA_UA = "open-jobhunt/1.0 (+https://github.com; reads public job data from storage.stapply.ai)";
export const READ_TIMEOUT_MS = 15 * 60_000;
export const MAX_BYTES = 800 * 1024 * 1024;       // a read that needs more than this is not the file we expected
export const SOURCES = ["workday", "amazon", "google", "apple", "meta", "tesla", "tiktok"];
export const REQUIRED_COLUMNS = ["url", "apply_url", "title", "company", "location", "country_iso", "posted_at", "ats_id", "description", "is_stale"];
const GAP = 200;          // rows between two wanted rows that are still read in one range
const SLICE_ROWS = 800;   // the most rows whose text is held in memory at once
const MAX_TEXT = 16_000, MAX_TITLE = 300, MAX_LOCATION = 1000, MAX_URL = 2000;
const CONCURRENCY = 4;
const WHOLE_BELOW = 40e6;     // a file this small is fetched whole, once
const KEEP_BYTES = 24e6;

/** An error with a code the caller can show. offline: no connection (the web page says "no internet"). */
class ExtraError extends Error {
  constructor(code, message, offline = false) { super(message ?? code); this.code = code; this.offline = offline; }
}

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
/** A date out of whatever the file holds (text, Date) as YYYY-MM-DD, else null. */
export function dayOf(v) {
  if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 10);
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) {
    const d = v.slice(0, 10);
    return isNaN(Date.parse(d + "T00:00:00Z")) ? null : d;
  }
  return null;
}

const MAX_TEXT_IN = 48_000;   // what is looked at of one description; the rest is cut BEFORE any pattern runs

/** Drop every <tag ...>...</tag> of one name, in one pass (no pattern that can run away on odd input). */
function dropBlocks(t, name) {
  const low = t.toLowerCase();
  let out = "", at = 0;
  for (;;) {
    const a = low.indexOf("<" + name, at);
    if (a < 0 || !/[\s>/]/.test(low[a + name.length + 1] ?? ">")) { if (a >= 0) { out += t.slice(at, a + 1); at = a + 1; continue; } break; }
    const b = low.indexOf("</" + name, a);
    out += t.slice(at, a) + " ";
    if (b < 0) {
      // never closed: only the tag goes (to its ">" when that comes before the next "<"), the text after it stays
      const gt = low.indexOf(">", a), lt = low.indexOf("<", a + 1);
      at = gt >= 0 && (lt < 0 || gt < lt) ? gt + 1 : a + 1 + name.length;
      continue;
    }
    const c = low.indexOf(">", b);
    at = c < 0 ? t.length : c + 1;
  }
  return out + t.slice(at);
}

/** Posting text as plain text; descriptions are mostly text already, a few are HTML. */
export function plainText(v) {
  let t = typeof v === "string" ? v.slice(0, MAX_TEXT_IN) : "";
  if (/<\/?[a-z][^<>]*>/i.test(t)) {
    t = dropBlocks(dropBlocks(t, "script"), "style")
      .replace(/<li[^<>]*>/gi, "\n- ").replace(/<br\s*\/?>|<\/(p|div|h[1-6]|ul|ol)>/gi, "\n").replace(/<[^<>]+>/g, " ")
      .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  }
  const out = [];
  let blank = 0;
  for (const raw of t.replace(/[ \t\u00a0\f\v\r]+/g, " ").split("\n")) {
    const l = raw.trim();
    if (!l) { if (++blank === 1 && out.length) out.push(""); continue; }
    blank = 0;
    out.push(l);
  }
  return out.join("\n").trim().slice(0, MAX_TEXT);
}

const cut = (v, n) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
const hashId = (url) => crypto.createHash("sha256").update(url).digest("hex").slice(0, 16);

// ---------------------------------------------------------------- the company list (contract A)

/** Read and check pipeline/extra_sources.json. Returns { maxAgeDays, newWithinDays, skip: RegExp | null, bySite, byHost }. */
export function loadSources(file) {
  let j;
  try { j = JSON.parse(fs.readFileSync(file, "utf8")); } catch { throw new ExtraError("no_sources", "pipeline/extra_sources.json is missing or is not JSON"); }
  if (!j || !Array.isArray(j.companies) || !j.companies.length) throw new ExtraError("no_sources", "extra_sources.json lists no companies");
  const num = (v, d) => (Number.isFinite(v) && v > 0 && v < 400 ? Math.floor(v) : d);
  let skip = null;
  if (typeof j.skip_title === "string" && j.skip_title) {
    try { skip = new RegExp(j.skip_title.replace(/^\(\?i\)/, ""), "i"); } catch { throw new ExtraError("no_sources", "skip_title is not a pattern"); }
  }
  const bySite = new Map(), byHost = new Map();
  for (const c of j.companies) {
    if (!c || typeof c.name !== "string" || !c.name || !SOURCES.includes(c.source) || typeof c.board !== "string" || !c.board || typeof c.host !== "string" || !c.host) continue;
    const host = c.host.toLowerCase();
    const e = { name: c.name, source: c.source, board: c.board, host };
    if (c.source === "workday") {
      if (typeof c.site !== "string" || !c.site) continue;
      bySite.set(`${host}|${c.site.toLowerCase()}`, e);
    } else byHost.set(`${c.source}|${host}`, e);
  }
  if (!bySite.size && !byHost.size) throw new ExtraError("no_sources", "extra_sources.json has no usable company");
  return { maxAgeDays: num(j.max_age_days, 3), newWithinDays: num(j.new_within_days, 30), skip, bySite, byHost };
}

/** The company a posting url belongs to, or null (not https, or a host/site that is not on the list: dropped). */
export function companyOf(src, source, rawUrl, onBad = () => {}) {
  let u;
  try { u = new URL(rawUrl); } catch { onBad(); return null; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
  const host = u.hostname.toLowerCase();
  if (source === "workday") {
    const segs = u.pathname.split("/").filter(Boolean);
    if (segs.length && /^[a-z]{2}(-[a-z]{2,4})?$/i.test(segs[0])) segs.shift();   // en-US
    if (!segs.length) return null;
    let site;
    try { site = decodeURIComponent(segs[0]).toLowerCase(); } catch { onBad(); return null; }   // one bad %-escape skips this row only
    return src.bySite.get(`${host}|${site}`) ?? null;
  }
  return src.byHost.get(`${source}|${host}`) ?? null;
}

// ---------------------------------------------------------------- the network (HTTP Range, one host, no wandering)

/**
 * A fetch that only talks to one host, never follows a redirect to another, and counts what it fetched.
 * base: "https://storage.stapply.ai" (tests: a local server). Returns { get(url, headers) -> Response, stats }.
 */
export function makeNet({ base, fetchFn = globalThis.fetch, signal, maxBytes = MAX_BYTES }) {
  const origin = new URL(base);
  const stats = { bytes: 0, requests: 0 };
  const hook = { onBytes: null };   // told after every answer that was read (the progress lines go on while one part is under way)
  let waiting = [], active = 0;
  const slot = async () => {
    if (active >= CONCURRENCY) await new Promise((r) => waiting.push(r));
    active++;
  };
  const free = () => { active--; waiting.shift()?.(); };
  const sameHost = (u) => u.protocol === origin.protocol && u.host === origin.host;

  async function get(rawUrl, headers = {}) {
    let u = new URL(rawUrl);
    for (let hop = 0; hop <= 3; hop++) {
      if (!sameHost(u)) throw new ExtraError("bad_host", `refused to request ${u.host}`);
      stats.requests++;
      let r;
      try {
        r = await fetchFn(u, { headers: { "User-Agent": EXTRA_UA, "Accept-Encoding": "identity", ...headers }, redirect: "manual", signal });
      } catch (e) {
        if (signal?.aborted) throw new ExtraError("timeout", "the read took too long");
        throw new ExtraError("network", String(e?.cause?.code ?? e?.message ?? e), true);
      }
      if (r.status >= 300 && r.status < 400) {
        const loc = r.headers.get("location");
        try { await r.body?.cancel(); } catch { /* gone */ }
        if (!loc) throw new ExtraError("bad_redirect");
        u = new URL(loc, u);
        continue;
      }
      return r;
    }
    throw new ExtraError("bad_redirect", "too many redirects");
  }

  /** The body of an answer, read as it comes: more than `limit` bytes is refused at once, a cut connection is a network error. */
  async function body(r, limit) {
    const len = Number(r.headers.get("content-length"));
    if (len > limit) { try { await r.body?.cancel(); } catch { /* gone */ } throw new ExtraError("too_big", "the answer is bigger than expected"); }
    const parts = [];
    let n = 0;
    try {
      if (r.body) for await (const c of r.body) {
        n += c.byteLength;
        if (n > limit) throw new ExtraError("too_big", "the answer is bigger than expected");
        parts.push(c);
      }
    } catch (e) {
      try { await r.body?.cancel(); } catch { /* gone */ }
      if (e instanceof ExtraError) throw e;
      if (signal?.aborted) throw new ExtraError("timeout", "the read took too long");
      throw new ExtraError("network", String(e?.cause?.code ?? e?.message ?? e), true);
    }
    return Buffer.concat(parts, n);
  }

  /** The bytes [start, end) of a file. Only a 206 answer is accepted: a 200 would be the whole file. */
  async function range(fileUrl, start, end, meta) {
    await slot();
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          const r = await get(fileUrl, { Range: `bytes=${start}-${end - 1}` });
          if (r.status !== 206) {
            try { await r.body?.cancel(); } catch { /* gone */ }
            if (r.status === 200) throw new ExtraError("no_range", "the server does not do byte ranges");
            throw new ExtraError(r.status >= 500 ? "server" : "http_" + r.status, `HTTP ${r.status}`, false);
          }
          const total = Number(/\/(\d+)\s*$/.exec(r.headers.get("content-range") ?? "")?.[1]);
          const etag = r.headers.get("etag");
          if ((meta.size && total && total !== meta.size) || (meta.etag && etag && etag !== meta.etag)) throw new ExtraError("changed", "the file changed while it was read");
          if (!meta.etag && etag) meta.etag = etag;
          const got = await body(r, end - start);
          const buf = got.buffer.slice(got.byteOffset, got.byteOffset + got.byteLength);
          if (buf.byteLength !== end - start) throw new ExtraError("short", "a range came back short", true);
          stats.bytes += buf.byteLength;
          hook.onBytes?.();
          if (stats.bytes > maxBytes) throw new ExtraError("too_big", "the read needs far more data than expected");
          return buf;
        } catch (e) {
          // a network hiccup or a server error is tried again twice; everything else is final
          const again = e instanceof ExtraError && (e.offline || e.code === "server") && !signal?.aborted && attempt < 2;
          if (!again) throw e;
          await new Promise((res) => setTimeout(res, 500 * (attempt + 1)));
        }
      }
    } finally { free(); }
  }

  /**
   * hyparquet's AsyncBuffer for one file. A small file (the page index is only worth it for the big one) is fetched once,
   * whole; for a big one the last few answers are kept, because two neighbouring reads share the page at their edge.
   */
  const buffer = (fileUrl, size, wholeBelow = WHOLE_BELOW) => {
    const meta = { size, etag: null };
    if (size <= wholeBelow) {
      let all = null;
      return { byteLength: size, slice: async (s, e) => (all ??= range(fileUrl, 0, size, meta)).then((b) => b.slice(s, Math.min(e ?? size, size))) };
    }
    const kept = [];   // { s, e, buf }, newest last, at most KEEP_BYTES
    return {
      byteLength: size,
      async slice(s, e) {
        e = Math.min(e ?? size, size);
        const hit = kept.find((k) => k.s <= s && e <= k.e);
        if (hit) return hit.buf.slice(s - hit.s, e - hit.s);
        const buf = await range(fileUrl, s, e, meta);
        kept.push({ s, e, buf });
        let sum = kept.reduce((n, k) => n + k.buf.byteLength, 0);
        while (sum > KEEP_BYTES && kept.length > 1) sum -= kept.shift().buf.byteLength;
        return buf;
      },
    };
  };

  async function json(url, limit = 2_000_000) {
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await get(url);
        if (!r.ok) { try { await r.body?.cancel(); } catch { /* gone */ } throw new ExtraError(r.status >= 500 ? "server" : "http_" + r.status, `HTTP ${r.status}`); }
        const buf = await body(r, limit);
        stats.bytes += buf.length;
        try { return JSON.parse(buf.toString("utf8")); } catch { throw new ExtraError("bad_manifest", "the manifest is not JSON"); }
      } catch (e) {
        if (e instanceof ExtraError && e.code === "too_big") throw new ExtraError("bad_manifest", "the manifest is far bigger than expected");
        const again = e instanceof ExtraError && (e.offline || e.code === "server") && !signal?.aborted && attempt < 2;
        if (!again) throw e;
        await new Promise((res) => setTimeout(res, 500 * (attempt + 1)));
      }
    }
  }
  return { get, json, buffer, stats, hook };
}

// ---------------------------------------------------------------- one source

/** Row groups' { start, rows } with the global row index of the first row. */
function groupsOf(md) {
  let n = 0;
  return md.row_groups.map((g) => { const x = { start: n, rows: Number(g.num_rows) }; n += x.rows; return x; });
}

/** The date a stale_sources entry names (a date text, or an object holding one), as YYYY-MM-DD, or null. */
export function staleDay(v, depth = 0) {
  const d = dayOf(v);
  if (d) return d;
  if (v && typeof v === "object" && depth < 2) {
    const found = Object.values(v).map((x) => staleDay(x, depth + 1)).filter(Boolean).sort();
    return found.at(-1) ?? null;
  }
  return null;
}

/** The job_key pipeline/extra.py gives a row (a Workday job is named by the last part of its address). */
export function libraryKey(source, board, id, url) {
  if (source === "workday") {
    // as Python's urlsplit reads it: the path as written (non-English letters and %-escapes stay as they are), not as URL() re-writes it
    const path = String(url).replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "").split(/[?#]/)[0];
    const last = path.split("/").filter(Boolean).at(-1);
    if (last) return `${board}:${last}`;
  }
  return `${board}:${id}`;
}

/** The job_keys of the open jobs the library already holds from this source (pipeline/out/jobs.v1.jsonl.gz), or an empty set. */
export async function libraryKeys(file) {
  const keys = new Set();
  if (!file || !fs.existsSync(file)) return keys;
  try {
    for await (const j of streamJsonl(file, { onBad: () => {} })) if (j && j.source === "stapply" && j.status === "open") {
      // a job that joined several postings is held under every key it has
      if (typeof j.job_key === "string") keys.add(j.job_key);
      if (Array.isArray(j.job_keys)) for (const k of j.job_keys) if (typeof k === "string") keys.add(k);
    }
  } catch { /* no library, or a damaged one: nothing is held by it */ }
  return keys;
}

/** Merge sorted row numbers into [from, to) ranges; wanted rows less than GAP apart share one. */
export function mergeRanges(rows, gap = GAP) {
  const out = [];
  for (const p of rows) {
    const l = out.at(-1);
    if (l && p - l[1] <= gap) l[1] = p + 1; else out.push([p, p + 1]);
  }
  return out;
}

/**
 * Read one source file. Returns { rows: number of rows in the file per board, jobs: [...] }, and writes the job lines
 * into `sink(line)` as they are found. prev: Map(board:id -> previous line); a job in it keeps its text, location and
 * is never fetched again, and is kept even when older than newWithinDays.
 */
async function scanSource({ net, src, source, info, prev, lib = new Set(), today, sink, setAge, log, wholeBelow, onGroup = () => {} }) {
  const fileUrl = info.parquet;
  const size = info.parquet_size_bytes;
  const file = net.buffer(fileUrl, size, wholeBelow);
  const md = await parquetMetadataAsync(file);
  const have = new Set(md.schema.map((s) => s.name));
  const missing = REQUIRED_COLUMNS.filter((c) => !have.has(c));
  if (missing.length) throw new ExtraError("columns", `${source} has no column ${missing.join(", ")}`);
  // the job text must be readable page by page, or reading it would mean downloading whole row groups
  const descIdx = md.row_groups.length ? md.row_groups[0].columns.findIndex((c) => c.meta_data?.path_in_schema?.join(".") === "description") : -1;
  if (size > wholeBelow && md.row_groups.some((g) => !g.columns[descIdx]?.offset_index_offset)) throw new ExtraError("no_index", `${source} has no page index`);

  const groups = groupsOf(md);
  const boards = {};            // rows of each company in the file (stale ones included)
  const staleRows = {};         // ... of which Stapply marks is_stale: "not refreshed this time, carried over", not "closed"
  const held = [];              // jobs we already hold: they keep their text and are never fetched again
  const picks = [];             // wanted rows that still need their text
  let badUrls = 0;
  const seen = new Set();
  const oldest = isoDay(today - setAge * 86400_000);
  let groupsDone = 0;
  for (const g of groups) {
    const rows = await parquetReadObjects({ file, metadata: md, columns: ["url", "title", "country_iso", "posted_at", "ats_id", "is_stale"], rowStart: g.start, rowEnd: g.start + g.rows, compressors });
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const co = typeof r.url === "string" ? companyOf(src, source, r.url, () => { badUrls++; }) : null;
      if (!co) continue;
      boards[co.board] = (boards[co.board] ?? 0) + 1;
      const stale = r.is_stale === true;
      if (stale) staleRows[co.board] = (staleRows[co.board] ?? 0) + 1;
      if (String(r.country_iso ?? "").toUpperCase() !== "US" || typeof r.title !== "string" || !r.title.trim()) continue;
      if (src.skip && src.skip.test(r.title)) continue;
      const id = cut(String(r.ats_id ?? ""), 200) || hashId(r.url);
      const key = `${co.board}:${id}`;
      if (seen.has(key)) continue;
      const posted = dayOf(r.posted_at);
      const old = prev.get(key);
      // held by the library (pipeline/out) although this program's own file lost it: still held, though old or stale
      const inLibrary = !old && lib.size > 0 && lib.has(libraryKey(source, co.board, id, r.url));
      if (!old && !inLibrary && ((posted && posted < oldest) || stale)) continue;   // a stale row we do not hold is not taken
      seen.add(key);
      const line = { board: co.board, id, company: co.name, title: cut(r.title, MAX_TITLE), url: cut(r.url, MAX_URL), posted };
      if (old) held.push({ ...line, location: old.location ?? "", text: old.text ?? "" });
      else picks.push({ row: g.start + i, line, atsId: String(r.ats_id ?? "") });
    }
    onGroup(++groupsDone, groups.length);
  }
  // a company whose every row is stale was not read this time: it is not in boards (nothing is closed) and its old rows stay as they were
  for (const b of Object.keys(boards)) if (staleRows[b] === boards[b]) delete boards[b];
  for (const l of held) if (boards[l.board]) sink(l);
  log(`${source}: first look done, ${picks.length} texts to fetch, ${Math.round(net.stats.bytes / 1e6)} MB so far`);
  picks.sort((a, b) => a.row - b.row);
  // Round two, called after every source has been looked at: the text of the new ones, a range of rows at a time.
  // onPicks(n) says how many of the texts to fetch have been dealt with.
  const fetchTexts = async (onPicks = () => {}) => {
  let got = 0;
  for (const [from, to] of mergeRanges(picks.map((p) => p.row))) {
    let k = picks.findIndex((p) => p.row >= from);
    for (let a = from; a < to; a += SLICE_ROWS) {
      const b = Math.min(to, a + SLICE_ROWS);
      log(`${source}: rows ${a}-${b}`);
      const rows = await parquetReadObjects({ file, metadata: md, columns: ["description", "location", "ats_id"], rowStart: a, rowEnd: b, compressors, useOffsetIndex: true });
      for (; k < picks.length && picks[k].row < b; k++) {
        const p = picks[k], r = rows[p.row - a];
        // the row must be the one the first look found (same job number), or it is left out
        if (!r || (p.atsId && String(r.ats_id ?? "") !== p.atsId)) continue;
        sink({ ...p.line, location: cut(r.location, MAX_LOCATION), text: plainText(r.description) });
        got++;
      }
      onPicks(k);
    }
  }
  picks.length = 0;      // nothing of this source is needed any more: it does not wait in memory for the other sources
  return got;
  };
  return { boards, badUrls, picks: picks.length, fetchTexts };
}

// ---------------------------------------------------------------- the whole read

const writeAtomic = (file, data) => {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
};

/**
 * One read. Options: dir (pipeline/.work/extra), sourcesFile, base, fetchFn, now (ms), timeoutMs, onlySources.
 * Returns { status, code?, dataDate, jobs, boards, bytes, requests, failed: [sources], message? }; never throws.
 *   ok       the data is fresh and was written
 *   stale    the data is older than max_age_days: only meta.json is rewritten (checked_at), no new jobs
 *   offline  nothing could be reached
 *   failed   anything else (bad manifest, columns changed, timeout ...)
 */
export async function readExtra(opts) {
  // dir: where the data in use is (pipeline/.work/extra; what the last read left is read from here). outDir: where this read puts
  // its answer; by default the same place, but the web app gives a folder beside it and moves the files over when no run.py is running.
  const { dir, sourcesFile, base = EXTRA_BASE, fetchFn, now = Date.now(), timeoutMs = READ_TIMEOUT_MS, log = () => {}, wholeBelow = WHOLE_BELOW } = opts;   // opts.libraryFile: pipeline/out/jobs.v1.jsonl.gz
  const outDir = opts.outDir ?? dir;
  const signal = AbortSignal.timeout(timeoutMs);
  const net = makeNet({ base, fetchFn, signal });
  const result = (o) => ({ dataDate: null, jobs: 0, boards: {}, failed: [], ...o, sourceAt, bytes: net.stats.bytes, requests: net.stats.requests });
  let temps = [];
  let sourceAt = null;      // the manifest's generated_at, once it has been read
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    for (const d of new Set([dir, outDir])) for (const f of fs.readdirSync(d)) if (/\.tmp$/.test(f)) fs.rmSync(path.join(d, f), { force: true });   // left by a read that was killed
    const src = loadSources(sourcesFile);
    const configured = SOURCES.filter((s) => [...src.bySite.values(), ...src.byHost.values()].some((c) => c.source === s));
    const wanted = SOURCES.filter((s) => [...src.bySite.values(), ...src.byHost.values()].some((c) => c.source === s) && (!opts.onlySources || opts.onlySources.includes(s)));

    const man = await net.json(`${base}/jobs/v1/manifest.json`);
    const gen = typeof man?.generated_at === "string" ? Date.parse(man.generated_at) : NaN;
    if (!man || typeof man !== "object" || isNaN(gen) || !man.by_ats || typeof man.by_ats !== "object") throw new ExtraError("bad_manifest", "the manifest has no generated_at or by_ats");
    if (gen - now > 86400_000) throw new ExtraError("future", "the data's date is in the future");   // pipeline/extra.py refuses it too
    const dataDate = isoDay(gen);
    sourceAt = new Date(gen).toISOString();
    const stale = man.stale_sources && typeof man.stale_sources === "object" ? new Set(Object.keys(man.stale_sources)) : new Set();
    const metaFile = path.join(dir, "meta.json");
    const jobsFile = path.join(dir, "jobs.jsonl.gz");
    const tooOld = now - gen > src.maxAgeDays * 86400_000;
    // Stapply itself calls every source we read stale: the same as data that is too old (nothing new, nothing closed)
    const allStale = !tooOld && wanted.length > 0 && wanted.every((s) => stale.has(s));
    if (allStale) {
      // the data's date is then the sources' own (the newest of them), never the day this was looked at; none given: no date
      const days = wanted.map((s) => staleDay(man.stale_sources[s])).filter(Boolean).sort();
      sourceAt = days.length ? `${days.at(-1)}T00:00:00.000Z` : null;
    }
    if (tooOld || allStale) {
      // too old: no new jobs, and run.py closes nothing. The old jobs file stays (its text is reused later).
      writeAtomic(metaFile, JSON.stringify({ on: true, generated_at: new Date(gen).toISOString(), checked_at: new Date(now).toISOString(), boards: {} }));
      return result({ status: "stale", code: "stale", dataDate, dataAt: sourceAt });
    }

    // the same data as the last read, read the same way: nothing new to fetch, only the time of this look is written
    const sha = crypto.createHash("sha256").update(fs.readFileSync(sourcesFile)).digest("hex").slice(0, 16);
    try {
      const old = JSON.parse(fs.readFileSync(metaFile, "utf8"));
      // (a source Stapply lists as stale stays stale for the same data: it does not call for another download of the others)
      if (old.on === true && old.generated_at === new Date(gen).toISOString() && old.sources_sha === sha && Array.isArray(old.failed) && old.failed.every((s) => stale.has(s))
        && old.boards && Object.keys(old.boards).length && fs.existsSync(jobsFile)) {
        writeAtomic(metaFile, JSON.stringify({ ...old, checked_at: new Date(now).toISOString() }));
        return result({ status: "ok", dataDate, dataAt: sourceAt, jobs: 0, boards: old.boards, failed: old.failed, unchanged: true });
      }
    } catch { /* no usable earlier read: read */ }

    // the manifest says what each file is; check it before asking for anything big
    const infos = {};
    for (const s of wanted) {
      const i = man.by_ats[s];
      if (stale.has(s)) continue;                       // Stapply itself says this source is old: its companies stay out of boards
      let ok = i && typeof i === "object" && Array.isArray(i.columns) && Number.isInteger(i.parquet_size_bytes) && i.parquet_size_bytes > 0 && typeof i.parquet === "string";
      if (ok) {
        if (REQUIRED_COLUMNS.some((c) => !i.columns.includes(c))) throw new ExtraError("columns", `the manifest of ${s} lacks a column we read`);
        try { const u = new URL(i.parquet); ok = u.protocol === new URL(base).protocol && u.host === new URL(base).host; } catch { ok = false; }
      }
      if (!ok) throw new ExtraError("bad_manifest", `the manifest entry of ${s} is not as expected`);
      infos[s] = i;
    }
    if (!Object.keys(infos).length) throw new ExtraError("bad_manifest", "no source to read");   // every source is stale: the old file stays as it is

    // what the last read left: used to skip refetching text, and to keep the rows of a company that is not read this time
    const known = new Set([...src.bySite.values(), ...src.byHost.values()].map((c) => c.board));
    const prev = new Map();
    if (fs.existsSync(jobsFile)) {
      try { for await (const j of streamJsonl(jobsFile, { onBad: () => {} })) if (j && typeof j.board === "string" && j.id != null && known.has(j.board)) prev.set(`${j.board}:${j.id}`, j); } catch { /* a damaged file: what was read before the damage is used */ }
    }
    // what the library holds from here counts as held as well: this program's own file may be lost or cut, and a job it held
    // that is older than 30 days is still in the source
    const lib = await libraryKeys(opts.libraryFile ?? path.join(process.env.OJ_PIPELINE_OUT || path.join(path.dirname(sourcesFile), "out"), "jobs.v1.jsonl.gz"));
    const sourceOf = new Map([...src.bySite.values(), ...src.byHost.values()].map((c) => [c.board, c.source]));
    /** Copy the old rows of this source's companies that were not read this time (all of them when `boards` is empty). */
    const carry = (s, read, sink) => { for (const j of prev.values()) if (sourceOf.get(j.board) === s && !read[j.board]) sink(j); };

    // one temporary file per source (gzip pieces join into one valid gzip file), so a source that fails leaves nothing behind
    const boards = {};
    const failed = [];
    const stalePassed = [];
    const errors = [];
    let jobs = 0, badUrls = 0;
    // the last thing said: while the lists are read there is no count of its own for a long time (each source is a big file), so the
    // megabytes so far are told again every `tickMs` with the same counts
    let cur = null, tickAt = 0;
    const emit = (o) => { cur = o; tickAt = Date.now(); opts.onProgress?.({ bytes: net.stats.bytes, ...o }); };
    // how far inside the source being looked at (row groups read / all): the part of the lists a source stands for moves while it is read
    const inSource = (i, n) => { if (cur?.part === "look") cur = { ...cur, frac: n ? i / n : 0 }; net.hook.onBytes?.(); };
    net.hook.onBytes = () => {
      if (!cur || !opts.onProgress || Date.now() - tickAt < (opts.tickMs ?? 500)) return;
      tickAt = Date.now();
      opts.onProgress({ bytes: net.stats.bytes, ...cur });
    };
    const recs = [];
    const open = (s) => {
      const tmp = path.join(outDir, `jobs.${s}.${process.pid}.tmp`);
      temps.push(tmp);
      const gz = zlib.createGzip({ level: 6 });
      const out = fs.createWriteStream(tmp);
      const rec = { s, tmp, gz, out, done: pipe(gz, out), n: 0, scan: null, failed: false };
      rec.sink = (line) => { rec.n++; gz.write(JSON.stringify(line) + "\n"); };
      return rec;
    };
    const fail = async (rec, e) => {
      const { s, tmp, gz, out } = rec;
      rec.failed = true;
      gz.destroy();
      out.destroy();
      rec.done.catch(() => {});
      fs.rmSync(tmp, { force: true });
      temps = temps.filter((t) => t !== tmp);
      if (signal.aborted) throw new ExtraError("timeout", "the read took too long");
      if (e instanceof ExtraError && (e.code === "columns" || e.code === "bad_host")) throw e;
      failed.push(s);
      errors.push(e);
      // a source that failed keeps its old rows as they were (none of its companies is in boards, so nothing of it is closed)
      const g2 = zlib.createGzip({ level: 6 }), o2 = fs.createWriteStream(tmp);
      const d2 = pipe(g2, o2);
      carry(s, {}, (l) => { g2.write(JSON.stringify(l) + "\n"); });
      g2.end();
      await d2;
      temps.push(tmp);
    };
    // Round one: every source is looked at (which rows we want, which texts we lack). Round two: the texts. So the number of
    // texts to fetch is known before the first one is fetched, and a progress bar made of it never goes back.
    let looked = 0;
    emit({ part: "look", done: 0, total: configured.length });
    for (const s of configured) {
      const rec = open(s);
      recs.push(rec);
      try {
        if (infos[s]) rec.scan = await scanSource({ net, src, source: s, info: infos[s], prev, lib, today: now, sink: rec.sink, setAge: src.newWithinDays, log, wholeBelow, onGroup: inSource });
        else stalePassed.push(s);
      } catch (e) { await fail(rec, e); }
      emit({ part: "look", done: ++looked, total: configured.length });
    }
    const totalTexts = recs.reduce((n, r) => n + (r.scan?.picks ?? 0), 0);
    let doneTexts = 0;
    emit({ part: "jobs", done: 0, total: totalTexts });
    for (const rec of recs) {
      if (rec.failed) continue;
      try {
        const r = rec.scan ?? { boards: {}, badUrls: 0, picks: 0 };
        if (rec.scan) {
          const base = doneTexts;
          await rec.scan.fetchTexts((k) => emit({ part: "jobs", done: Math.min(totalTexts, base + k), total: totalTexts }));
          doneTexts += rec.scan.picks;
          emit({ part: "jobs", done: doneTexts, total: totalTexts });
        }
        carry(rec.s, r.boards, (l) => { rec.gz.write(JSON.stringify(l) + "\n"); });
        rec.gz.end();
        await rec.done;
        rec.scan = null;
        Object.assign(boards, r.boards);
        badUrls += r.badUrls;
        jobs += rec.n;
      } catch (e) { await fail(rec, e); }
    }
    if (Object.keys(infos).every((s) => failed.includes(s))) {
      const e = errors[0];
      for (const t of temps) fs.rmSync(t, { force: true });
      temps = [];
      throw e instanceof ExtraError ? e : new ExtraError("failed", String(e?.message ?? e));
    }
    // the pieces become jobs.jsonl.gz; meta.json is written last, so a half-finished read is never taken for a whole one
    const all = path.join(outDir, `jobs.${process.pid}.all.tmp`);
    temps.push(all);
    const w = fs.createWriteStream(all);
    for (const t of temps.slice(0, -1)) {
      for await (const chunk of fs.createReadStream(t)) if (!w.write(chunk)) await new Promise((r) => w.once("drain", r));
    }
    await new Promise((res, rej) => w.end((e) => (e ? rej(e) : res())));
    fs.renameSync(all, path.join(outDir, "jobs.jsonl.gz"));
    for (const t of temps) fs.rmSync(t, { force: true });
    temps = [];
    failed.push(...stalePassed.filter((s) => stale.has(s)));   // a source Stapply lists as stale was not read: the read is partial
    writeAtomic(path.join(outDir, "meta.json"), JSON.stringify({ on: true, generated_at: new Date(gen).toISOString(), checked_at: new Date(now).toISOString(), boards, sources_sha: sha, failed }));
    return result({ status: "ok", dataDate, dataAt: sourceAt, jobs, boards, failed, badUrls, staged: outDir !== dir });
  } catch (e) {
    for (const t of temps) fs.rmSync(t, { force: true });
    const code = e instanceof ExtraError ? e.code : "failed";
    const offline = e instanceof ExtraError && e.offline;
    // format: the source changed what it publishes; trying again later does not help until this program is updated
    const format = e instanceof ExtraError && ["columns", "bad_manifest", "no_index"].includes(e.code);
    return result({ status: offline ? "offline" : "failed", code, format, message: String(e?.message ?? e).slice(0, 300) });
  }
}

/**
 * Only look at the list file (a few KB): is there something to download? Answers { status: "ok" | "offline" | "failed", need,
 * first, dataAt, reason }. need: the data differs from what the last read left (or the sources list changed, or a source failed
 * then); first: nothing was read before (the first download is the big one). Nothing is written.
 */
export async function peekExtra(opts) {
  const { dir, sourcesFile, base = EXTRA_BASE, fetchFn, now = Date.now(), timeoutMs = 20_000 } = opts;
  const signal = AbortSignal.timeout(timeoutMs);
  const net = makeNet({ base, fetchFn, signal });
  try {
    const src = loadSources(sourcesFile);
    const wanted = SOURCES.filter((s) => [...src.bySite.values(), ...src.byHost.values()].some((c) => c.source === s));
    const man = await net.json(`${base}/jobs/v1/manifest.json`);
    const gen = typeof man?.generated_at === "string" ? Date.parse(man.generated_at) : NaN;
    if (!man || typeof man !== "object" || isNaN(gen) || !man.by_ats || typeof man.by_ats !== "object") throw new ExtraError("bad_manifest", "the manifest has no generated_at or by_ats");
    const dataAt = new Date(gen).toISOString();
    const stale = man.stale_sources && typeof man.stale_sources === "object" ? new Set(Object.keys(man.stale_sources)) : new Set();
    const metaFile = path.join(dir, "meta.json"), jobsFile = path.join(dir, "jobs.jsonl.gz");
    let old = null;
    try { old = JSON.parse(fs.readFileSync(metaFile, "utf8")); } catch { /* nothing read before */ }
    const first = !(old && old.on === true && fs.existsSync(jobsFile));
    if (gen - now > 86400_000) return { status: "failed", need: false, first, dataAt, reason: "future" };
    if (now - gen > src.maxAgeDays * 86400_000 || (wanted.length > 0 && wanted.every((s) => stale.has(s)))) return { status: "ok", need: false, first, dataAt, reason: "stale" };
    const sha = crypto.createHash("sha256").update(fs.readFileSync(sourcesFile)).digest("hex").slice(0, 16);
    const same = !!old && old.on === true && old.generated_at === dataAt && old.sources_sha === sha && Array.isArray(old.failed) && old.failed.every((s) => stale.has(s))
      && !!old.boards && Object.keys(old.boards).length > 0 && fs.existsSync(jobsFile);
    return { status: "ok", need: !same, first, dataAt, reason: same ? "same" : "new", bytes: net.stats.bytes };
  } catch (e) {
    const offline = e instanceof ExtraError && e.offline;
    return { status: offline ? "offline" : "failed", need: false, first: false, dataAt: null, reason: String(e?.message ?? e).slice(0, 200) };
  }
}

/** A short fingerprint of the companies list: a download made for another list is not the one wanted now. */
export function sourcesSha(sourcesFile) {
  return crypto.createHash("sha256").update(fs.readFileSync(sourcesFile)).digest("hex").slice(0, 16);
}

/** The date and list of a finished download that waits in `dir` (meta.json is written last), or null. */
export function stagedInfo(dir) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
    if (!fs.existsSync(path.join(dir, "jobs.jsonl.gz")) || m.on !== true) return null;
    return { generatedAt: m.generated_at, sha: m.sources_sha ?? null };
  } catch { return null; }
}

/** Move a finished read (jobs file, then meta.json, which says it is whole) from the side folder to the folder run.py reads. */
export function swapStaged(from, to) {
  const j = path.join(from, "jobs.jsonl.gz"), m = path.join(from, "meta.json");
  if (!fs.existsSync(j) || !fs.existsSync(m)) return false;
  fs.mkdirSync(to, { recursive: true });
  fs.renameSync(j, path.join(to, "jobs.jsonl.gz"));
  fs.renameSync(m, path.join(to, "meta.json"));
  return true;
}

/** Switched off: meta.json says so and the jobs file goes (contract B). */
export function writeOff(dir) {
  fs.mkdirSync(dir, { recursive: true });
  writeAtomic(path.join(dir, "meta.json"), JSON.stringify({ on: false }));
  fs.rmSync(path.join(dir, "jobs.jsonl.gz"), { force: true });
}
