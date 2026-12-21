// What a profile must hold before the daily feed starts (PRD F4), and the checks on what a user may type into it.
// Shared by the onboarding page, the profile page and the profile API. No imports but one plain file, so a plain Node test can load it.
import { readPhone } from "./phone.ts";

export type HeaderInput = { name?: string | null; email?: string | null; phone?: string | null; linkedin?: string | null; location?: string | null; website?: string | null };
export type RequiredInput = {
  needs_sponsor: boolean | null; visa_status: string | null; grad_date: string | null; target_roles: string[]; target_places: string[];
  resume_header?: HeaderInput | null;
};

/** The five answers that decide what the feed may show. */
export const BASICS = [
  { key: "needs_sponsor", zh: "要不要担保", en: "Sponsorship" },
  { key: "visa_status", zh: "身份", en: "Status" },
  { key: "grad_date", zh: "毕业时间", en: "Graduation" },
  { key: "target_roles", zh: "想做的方向", en: "Directions" },
  { key: "target_places", zh: "想去的地方", en: "Places" },
] as const;

// The name and email are printed at the top of every resume: without them the first download would say "Your Name",
// so they are asked before the feed starts, not after.
export const REQUIRED = [...BASICS, { key: "resume_header", zh: "简历抬头（姓名和邮箱）", en: "Resume header (name and email)" }] as const;

const empty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

export function missingBasics(p: Omit<RequiredInput, "resume_header">) {
  return BASICS.filter((r) => empty(p[r.key]));
}

export function missingRequired(p: RequiredInput) {
  return REQUIRED.filter((r) => (r.key === "resume_header" ? !headerReady(p.resume_header) : empty(p[r.key])));
}

// ---------------------------------------------------------------- the resume header

// What the PDF can print (lib/pdf.ts keeps Latin-1 only and silently drops the rest): a header in Chinese characters
// would come out empty, so it is refused here with a message that says what to type instead.
const LETTER = "A-Za-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u00FF";
const NAME = new RegExp(`^[${LETTER}][${LETTER} .,'\\u2019-]*$`);
const LETTERS = new RegExp(`[${LETTER}]`, "g");
const PRINTABLE = /^[\x20-\x7e\xa0-\xff’]*$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A name as it can appear on an English resume: Latin letters, spaces, and . , ' - between them. */
export function latinName(name: unknown): name is string {
  if (typeof name !== "string") return false;
  const n = name.trim();
  return n.length <= 80 && NAME.test(n) && (n.match(LETTERS) ?? []).length >= 2;
}

export const headerReady = (h: HeaderInput | null | undefined) => !!h && latinName(h.name) && EMAIL.test((h.email ?? "").trim());

/** Why a header cannot be saved: a fixed code the page turns into a sentence, or null when it is fine. onFile: the phone that is saved
 *  now. A number from before the check (lib/phone.ts) stays as it is while the user changes something else, so it blocks nothing. */
export function headerProblem(h: HeaderInput, onFile?: string | null): "name_required" | "name_not_latin" | "email_invalid" | "phone_invalid" | "header_not_latin" | null {
  const name = (h.name ?? "").trim();
  if (!name) return "name_required";
  if (!latinName(name)) return "name_not_latin";
  const email = (h.email ?? "").trim();
  if (!EMAIL.test(email) || !PRINTABLE.test(email)) return "email_invalid";
  const phone = (h.phone ?? "").trim();
  if (phone && phone !== (onFile ?? "").trim() && !readPhone(phone).ok) return "phone_invalid";
  for (const k of ["phone", "linkedin", "location", "website"] as const) if (!PRINTABLE.test(h[k] ?? "")) return "header_not_latin";
  return null;
}

// ---------------------------------------------------------------- the time zone

/** The name of a real IANA time zone ("America/New_York") as it was given, or null for anything else. The daily run
 *  and the daily limit compute the user's day from this value, so nothing that Intl cannot use may be stored. The
 *  name is not rewritten to Intl's own spelling (it would turn "Asia/Kolkata" into "Asia/Calcutta" on some systems
 *  and the select would no longer show what the user picked). */
export function timeZoneOf(tz: unknown): string | null {
  if (typeof tz !== "string" || tz.length > 64) return null;
  if (tz === "UTC") return "UTC";
  if (!/^[A-Z][A-Za-z]+(\/[A-Z][A-Za-z0-9_+-]*)+$/.test(tz)) return null; // "Area/City": no abbreviations ("EST"), no offsets ("+05:00")
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

/** The zones most users live in, shown first in the select. */
export const US_ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"];

/** Every zone this device knows, the US ones first; `also` (the stored value) is always in the list. */
export function timeZones(also?: string | null): string[] {
  let all: string[] = [];
  try { all = Intl.supportedValuesOf("timeZone"); } catch { /* an old browser: the US zones and the stored one */ }
  return [...new Set([...US_ZONES, ...(also ? [also] : []), ...all])];
}

// ---------------------------------------------------------------- facts

/** At most this many facts per user: every tailoring call sends all of them to the model. */
export const MAX_FACTS = 200;

// Letters and digits only, lower case: how a quote is compared with what the user wrote (spacing, punctuation and
// full-width forms differ between what was typed and what the model copies).
const bare = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** True when a fact's quote really is in the user's own words: every part of it (the model may join two sentences
 *  with "...") is found in the text. The onboarding chat does not save a fact that fails: nothing may enter the
 *  profile that the user did not write, whatever the model was talked into. */
export function quoted(quote: string | null | undefined, source: string) {
  const text = bare(source);
  const parts = (quote ?? "").split(/\.{3,}|…|\n+/).map(bare).filter((x) => x.length >= 2);
  return parts.length > 0 && parts.every((x) => text.includes(x));
}
