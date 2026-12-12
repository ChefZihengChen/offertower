import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// The token `node oj.mjs` sends to the agent door (lib/agent.ts), and where the app is listening. Both files are in
// web/.devdata, which never leaves this computer (.gitignore). Made when the server starts (src/instrumentation.ts).
const DIR = process.env.OJ_DATA_DIR ? path.resolve(process.env.OJ_DATA_DIR) : path.resolve(process.cwd(), ".devdata");
export const TOKEN_FILE = path.join(DIR, "agent-token");
export const URL_FILE = path.join(DIR, "agent-url");

/** The token, made on first use: 32 random bytes, readable only by this computer's user. */
export function agentToken(): string {
  try {
    const t = fs.readFileSync(TOKEN_FILE, "utf8").trim();
    if (/^[0-9a-f]{64}$/.test(t)) {
      if ((fs.statSync(TOKEN_FILE).mode & 0o077) !== 0) fs.chmodSync(TOKEN_FILE, 0o600);   // only this computer's user
      return t;
    }
  } catch { /* first start */ }
  fs.mkdirSync(DIR, { recursive: true });
  const t = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(TOKEN_FILE, t + "\n", { mode: 0o600 });
  return t;
}

/** Note the address the app answers on, for oj.mjs. */
export function noteUrl(port: string | number | undefined) {
  if (!port || !/^\d{2,5}$/.test(String(port))) return;
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(URL_FILE, `http://127.0.0.1:${port}\n`);
}

/** null when a request with these headers may use the agent door; otherwise why not. A web page's requests always
 *  carry Origin or Sec-Fetch-Site; oj.mjs sends neither (Node's fetch does send Sec-Fetch-Mode, so that one says
 *  nothing). The token is compared in constant time. */
export function refusedBy(h: { get(name: string): string | null }, token: string): "from_browser" | "no_token" | null {
  if (h.get("origin") || h.get("sec-fetch-site")) return "from_browser";
  const given = Buffer.from(h.get("x-oj-token") ?? "");
  const want = Buffer.from(token);
  return given.length === want.length && crypto.timingSafeEqual(given, want) ? null : "no_token";
}
