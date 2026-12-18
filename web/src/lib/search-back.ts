// The way back from a job's page to the search it was opened from. The search page puts its own conditions in the job's link as
// one parameter ("back"); the job page reads it here. The address bar is not to be trusted: only the six conditions of the search
// page and the page number are taken, each cut to the length the search page itself allows, and the link is built again from them,
// always as "/search?...". Nothing else of the parameter (another address, "//host", "javascript:", a key nobody knows) can reach it.

const KEYS = ["q", "company", "place", "sponsor", "fn", "level"] as const;
type Key = (typeof KEYS)[number];
/** How many characters (code points) of each condition the search page reads; the same numbers cut the way back. */
export const LIMITS: Record<Key, number> = { q: 80, company: 80, place: 60, sponsor: 40, fn: 40, level: 10 };
// The most a real way back holds is about 2,900 characters (back is the text of an address with its own %XX: two boxes of 80
// emoji at 12 characters each, a place of 60 emoji at 12, and the short conditions); the job's link then writes it once more
// (%25 for each %), about 4,000, far under what a server takes. This number is only how much of a longer text is read at all.
const READ = 20_000;

/** The text of a box as the search page reads it: no spaces around it, at most `max` characters counted as people count them
 *  (a code point: an emoji is one, never cut in half), and no space left at the new end. The one cut of this program, so the page
 *  and the way back give the same condition. */
export function clip(raw: string, max: number): string {
  const s = raw.trim();
  const cps = Array.from(s);
  return cps.length <= max ? s : cps.slice(0, max).join("").trim();
}

/** The job link's "back" value for a search: the conditions as the search page was given them (empty ones left out). */
export function backParam(o: Partial<Record<Key, string>> & { p?: number }): string {
  const sp = new URLSearchParams();
  for (const k of KEYS) { const v = clip(o[k] ?? "", LIMITS[k]); if (v) sp.set(k, v); }
  if (o.p && o.p > 0) sp.set("p", String(Math.min(o.p, 9999)));
  return sp.toString();
}

/** A job's address with the way back to the search that found it ("" back: the plain address). */
export function jobHref(jobKey: string, back: string): string {
  const base = `/jobs/${encodeURIComponent(jobKey)}`;
  return back ? `${base}?${new URLSearchParams({ back }).toString()}` : base;
}

/** The search address to go back to, from the untrusted "back" parameter; "/search" when it holds no condition. */
export function backHref(raw: unknown): string {
  const text = typeof raw === "string" ? raw : "";
  if (!text) return "/search";
  const from = new URLSearchParams(text.slice(0, READ));
  const out = new URLSearchParams();
  for (const k of KEYS) {
    const v = clip(from.get(k) ?? "", LIMITS[k]);
    if (v) out.set(k, v);
  }
  const p = from.get("p");
  if (p && /^\d{1,4}$/.test(p) && Number(p) > 0) out.set("p", String(Number(p)));
  const s = out.toString();
  return s ? `/search?${s}` : "/search";
}
