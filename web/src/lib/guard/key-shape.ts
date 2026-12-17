// Text that looks like a service credential must not be saved anywhere in this app (no page asks for one; the AI tools
// keep their own sign-in). Only the beginning of the usual credentials is recognised; the text itself is never put in
// an error, a log row or a return value: only the fact that something looked like one.

// the start of a credential plus enough of the rest that an ordinary word does not match ("sk-" inside "task-force")
const SHAPES: RegExp[] = [
  /(?<![A-Za-z0-9])sk-(?:ant-|proj-|svcacct-|admin-|or-v1-)?[A-Za-z0-9_-]{20,}/,
  /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{30,}/,
  /(?<![A-Za-z0-9])(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{30,}/,
  /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{20,}/,
  /(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}(?![A-Za-z0-9])/,
];

export const looksLikeKey = (s: string) => SHAPES.some((re) => re.test(s));

/** Does any text anywhere in this value (a parsed JSON body) look like a credential? */
export function bodyLooksLikeKey(v: unknown, depth = 0): boolean {
  if (typeof v === "string") return looksLikeKey(v);
  if (depth > 12 || !v || typeof v !== "object") return false;
  return Object.values(v as Record<string, unknown>).some((x) => bodyLooksLikeKey(x, depth + 1));
}
