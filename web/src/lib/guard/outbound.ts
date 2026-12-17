// The only door through which this web server sends a request to another computer. Every fetch in the server code goes
// through `outbound` (a test reads all the sources and fails on any other). It checks, before anything leaves:
//   - the purpose: which hosts may be asked (a fixed list per purpose; "page-read" is any public page the user pasted,
//     which also passes the address checks of lib/page-read.ts, run there)
//   - for "page-read": GET only, no body, no header but the browser-like ones
//   - the address, the headers and the body against the user's personal information (pii-core.mjs; the index file
//     is made by lib/guard/pii.ts and is read here, so this file has no database or alias imports and a plain Node
//     test can load it)
// A refusal throws OutboundBlocked (its message is a code, never the text that matched) and leaves a log row with the
// kinds found and the host, nothing else.
import fs from "node:fs";
import path from "node:path";
import { indexIsUsable, INDEX_FILE, scan, type PiiIndex } from "./pii-core.mjs";

export type Purpose = "ats-form" | "posting-api" | "page-read" | "public-data";

const HOSTS: Record<Exclude<Purpose, "page-read">, string[]> = {
  "ats-form": ["boards-api.greenhouse.io", "job-boards.greenhouse.io", "boards.greenhouse.io", "jobs.ashbyhq.com", "jobs.lever.co"],
  "posting-api": ["boards-api.greenhouse.io", "api.lever.co", "api.ashbyhq.com"],
  // the optional big-company jobs: public job data, GET only, nothing of the user's in it (lib/extra-read.mjs, run in a child process)
  "public-data": ["storage.stapply.ai"],
};
const PAGE_HEADERS = new Set(["user-agent", "accept", "accept-language"]);

export class OutboundBlocked extends Error {
  code: "host_not_allowed" | "personal_info" | "not_get" | "body_not_allowed" | "header_not_allowed" | "bad_url";
  kinds: string[];
  constructor(code: OutboundBlocked["code"], kinds: string[] = []) { super(code); this.code = code; this.kinds = kinds; }
}

const dataDir = () => (process.env.OJ_DATA_DIR ? path.resolve(process.env.OJ_DATA_DIR) : path.resolve(process.cwd(), ".devdata"));
const cache: { file: string; mtime: number; index: PiiIndex | null } = { file: "", mtime: -1, index: null };
function index(): PiiIndex | null {
  const file = path.join(dataDir(), INDEX_FILE);
  try {
    const m = fs.statSync(file).mtimeMs;
    if (file !== cache.file || m !== cache.mtime) { const x = JSON.parse(fs.readFileSync(file, "utf8")); cache.file = file; cache.mtime = m; cache.index = indexIsUsable(x) ? x : null; }
  } catch { cache.file = file; cache.mtime = -1; cache.index = null; }
  return cache.index;
}

const headerPairs = (h: HeadersInit | undefined): [string, string][] => (!h ? [] : h instanceof Headers ? [...h.entries()] : Array.isArray(h) ? h.map(([a, b]) => [a, b] as [string, string]) : Object.entries(h));

/** Check a request without sending it (the tests use this). Throws OutboundBlocked. */
export function checkOutbound(purpose: Purpose, input: string | URL, init: RequestInit = {}): URL {
  let u: URL;
  try { u = new URL(String(input)); } catch { throw new OutboundBlocked("bad_url"); }
  if (u.protocol !== "https:" && !(purpose === "page-read" && u.protocol === "http:")) throw new OutboundBlocked("bad_url");
  const host = u.hostname.toLowerCase();
  const method = (init.method ?? "GET").toUpperCase();
  const hasBody = init.body !== undefined && init.body !== null;
  if (purpose === "public-data" && (method !== "GET" || hasBody)) throw new OutboundBlocked(method !== "GET" ? "not_get" : "body_not_allowed");
  if (purpose === "page-read") {
    if (method !== "GET") throw new OutboundBlocked("not_get");
    if (hasBody) throw new OutboundBlocked("body_not_allowed");
    for (const [k] of headerPairs(init.headers)) if (!PAGE_HEADERS.has(k.toLowerCase())) throw new OutboundBlocked("header_not_allowed");
  } else if (!HOSTS[purpose].includes(host)) throw new OutboundBlocked("host_not_allowed");
  if (hasBody && typeof init.body !== "string") throw new OutboundBlocked("body_not_allowed");   // only text can be looked through
  const parts = [u.toString(), ...headerPairs(init.headers).map(([, v]) => v)];   // (scan() also looks at the URL-decoded form)
  if (typeof init.body === "string") parts.push(init.body);
  const kinds = scan(parts.join("\n"), index());
  if (kinds.length) throw new OutboundBlocked("personal_info", kinds);
  return u;
}

/** The check of `outbound` without the request: for a request that another process makes (the big-company download runs in
 *  a child process that cannot load this file on Node 20). Same refusal, same log row. Throws OutboundBlocked. */
export async function preflight(purpose: Purpose, input: string | URL, init: RequestInit = {}): Promise<URL> {
  let u: URL;
  try { u = checkOutbound(purpose, input, init); } catch (e) {
    if (e instanceof OutboundBlocked) {
      let host = "";
      try { host = new URL(String(input)).hostname.toLowerCase(); } catch { /* not a URL */ }
      // the guard of this process, when there is one (lib/guard/index.ts puts it on globalThis)
      const g = (globalThis as unknown as { __guard?: { note: (e: Record<string, unknown>) => Promise<boolean> } }).__guard;
      await g?.note({ event: "denied", actor: "system", action: "outbound", status: "refused", host, note: [e.code, e.kinds.length ? `found=${e.kinds.join("+")}` : ""].filter(Boolean).join(",") });
    }
    throw e;
  }
  return u;
}

export async function outbound(purpose: Purpose, input: string | URL, init: RequestInit = {}): Promise<Response> {
  return fetch(await preflight(purpose, input, init), init);
}
