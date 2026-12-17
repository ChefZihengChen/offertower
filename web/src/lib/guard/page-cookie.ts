// The page cookie: what separates "the user's browser loaded one of this app's pages" from "a program set a request header".
// proxy.ts hands a random value to every page load (a navigation, not a request a script makes) as an HttpOnly, SameSite=Strict cookie;
// the requests only the user may make (a one-time token, resume, API billing on, take-back) must carry it. Page scripts cannot
// read it (HttpOnly) and need not: the browser sends it with their same-origin requests.
//
// What this stops: a program that only writes `sec-fetch-site: same-origin` on a request. What it does not stop: a program
// of the same user that first loads a page like a browser (writing the navigation headers too) and keeps the cookie, or reads
// this file itself. What really gets stopped is only what Claude Code's hook (tools/ai-guard-hook.mjs) sees: a command that names the
// app's address in any spelling, a hand-written Sec-Fetch-* header, the cookie or this file, and the files such a command names
// (a curl config, a script) when they are not the project's own committed ones, read at the moment the command runs. What the hook
// cannot see is not stopped: another AI tool without the hook, an address or header put together at run time by a program,
// code that leaves no trace in the command or its files. "Only the user can resume" is a fence against a wandering AI, not a
// guarantee against a program set on getting round it. The README says so.
//
// No `server-only` and no project imports: proxy.ts and plain-Node tests load it.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const PAGE_COOKIE = "oj_page";
const FILE = "page-nonce";

const dataDir = () => (process.env.OJ_DATA_DIR ? path.resolve(process.env.OJ_DATA_DIR) : path.resolve(process.cwd(), ".devdata"));
let cached: { dir: string; value: string } | null = null;

/** The value handed out: made once per data folder (a file of its own, mode 0600) and kept, so a restart does not log the page out. */
export function pageNonce(): string {
  const dir = dataDir();
  if (cached?.dir === dir) return cached.value;
  const f = path.join(dir, FILE);
  let value = "";
  try { value = fs.readFileSync(f, "utf8").trim(); } catch { /* not made yet */ }
  if (!/^[A-Za-z0-9_-]{32,}$/.test(value)) {
    value = crypto.randomBytes(32).toString("base64url");
    try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.writeFileSync(f, value + "\n", { mode: 0o600 }); } catch { /* the cookie then lasts as long as this process */ }
  }
  cached = { dir, value };
  return value;
}

/** Does the request carry the cookie? */
export function hasPageCookie(req: Request): boolean {
  const raw = req.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === PAGE_COOKIE) {
      const got = v.join("=");
      const want = pageNonce();
      return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
    }
  }
  return false;
}

/** The value of the Set-Cookie header for a page load. */
export const pageCookieHeader = () => `${PAGE_COOKIE}=${pageNonce()}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`;

/** Is this request a page load (what a browser sends when the user opens or reloads a page)? */
export function isPageLoad(req: Request, pathname: string): boolean {
  if (req.method !== "GET") return false;
  if (pathname.startsWith("/api/") || pathname.startsWith("/_next/")) return false;
  const h = req.headers;
  return h.get("sec-fetch-dest") === "document" && h.get("sec-fetch-mode") === "navigate" && ["none", "same-origin"].includes(h.get("sec-fetch-site") ?? "");
}
