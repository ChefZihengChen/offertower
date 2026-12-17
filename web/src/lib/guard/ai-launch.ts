// What a background AI process gets and how its billing is read. Pure functions: whoever starts the process
// (lib/ai-cli.ts on the custom-materials line) calls them; the guard (core.ts) kills a process that is not on the
// user's subscription. Nothing here starts a process.

/** The environment variables an AI process may inherit, by name. Everything else is left out, and so is any value that
 *  looks like a credential: no key reaches the process through its environment, only its own sign-in works. */
const ENV_ALLOW = new Set([
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LANGUAGE", "TERM", "TMPDIR", "TMP", "TEMP", "TZ", "COLORTERM", "NO_COLOR",
  "SYSTEMROOT", "COMSPEC", "PATHEXT", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMFILES", "WINDIR",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME",
  "CLAUDE_CONFIG_DIR", "CODEX_HOME",                       // where the tool keeps its own sign-in
  "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS",
  // the proxy settings: the tool then reaches its own service the same way as in the user's terminal; where the network needs a proxy it
  // could not without them. An address that would send it to another service (a tool's own "base URL" variable) is not on the list
  "HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "NO_PROXY",
]);
const CREDENTIAL_SHAPE = /sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,}|(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{30,}/;

export function aiEnv(env: Record<string, string | undefined> = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== "string") continue;
    if (!(ENV_ALLOW.has(k.toUpperCase()) || /^LC_[A-Z_]+$/.test(k))) continue;
    if (CREDENTIAL_SHAPE.test(v)) continue;
    out[k] = v;
  }
  return out;
}

/** Whether this environment holds something an AI tool would bill by (only a yes or no; never the value). */
export const billingVarsIn = (env: Record<string, string | undefined> = process.env) =>
  Object.keys(env).some((k) => /^(ANTHROPIC|OPENAI|CODEX)_(API_KEY|AUTH_TOKEN)$/i.test(k) && !!env[k]);

/** Extra command-line words for Claude Code: a spending ceiling per call when the user allowed API billing (the tool's own
 *  estimate, so it may be passed by a little). */
export const claudeBillingArgs = (apiAllowed: boolean): string[] => (apiAllowed ? ["--max-budget-usd", "0.5"] : []);
/** Extra command-line words for Codex: sign in with the ChatGPT plan only, unless API billing was allowed. */
export const codexBillingArgs = (apiAllowed: boolean): string[] => (apiAllowed ? [] : ["-c", 'forced_login_method="chatgpt"']);

export type BillingSeen = "subscription" | "api" | "unknown";

/** One line of Claude Code's stream-json output. The first one (type "system", subtype "init") names where the
 *  credential came from: "none" is the subscription, anything else is billed by use. null for any other line. */
export function claudeInitBilling(line: string): BillingSeen | null {
  let o: { type?: unknown; subtype?: unknown; apiKeySource?: unknown } | null = null;
  try { o = JSON.parse(line); } catch { return null; }
  if (!o || o.type !== "system" || o.subtype !== "init") return null;
  if (o.apiKeySource === "none") return "subscription";
  return typeof o.apiKeySource === "string" && o.apiKeySource ? "api" : "unknown";
}

/** The text of `codex login status`. */
export function codexLoginBilling(text: string): BillingSeen {
  if (/logged in using chatgpt/i.test(text)) return "subscription";
  if (/logged in using an? api/i.test(text) || /api key/i.test(text)) return "api";
  return "unknown";
}
