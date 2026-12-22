// A phone number as it goes on a resume and into application forms: "+1 617 555 0123". One check for the page (the country
// code dropdown and the box), the profile API and the user's own AI. Nothing is guessed: a number that does not fit is
// refused with the reason, and one that is already on file is never rewritten without the user's click. No imports.

/** The dropdown. "other": the user types + and the country code themselves. */
export const PHONE_CODES = [
  { code: "1", zh: "+1 美国 / 加拿大", en: "+1 US / Canada", example: "617 555 0123" },
  { code: "86", zh: "+86 中国", en: "+86 China", example: "138 0013 8000" },
  { code: "91", zh: "+91 印度", en: "+91 India", example: "98765 43210" },
  { code: "other", zh: "其他国家", en: "Another country", example: "+44 20 7946 0958" },
] as const;
export type PhoneCode = (typeof PHONE_CODES)[number]["code"];

/** us, cn, in, other: the number does not fit that country's form. looks_cn: +1 is chosen and this is a Chinese mobile number.
 *  either: +1 is chosen and the eleven digits are a Chinese mobile number and, without the 1, a US number too (bothWays). */
export type PhoneWhy = "us" | "looks_cn" | "either" | "cn" | "in" | "other";
export type PhoneRead = { ok: true; value: string; code: PhoneCode } | { ok: false; why: PhoneWhy; code: PhoneCode };

const CN_MOBILE = /^1[3-9]\d{9}$/;
const US_NUMBER = /^[2-9]\d{2}[2-9]\d{6}$/;
const groups = (d: string, sizes: number[]) => { let at = 0; return sizes.map((n) => d.slice(at, (at += n))).join(" "); };

/** The country code a number itself starts with ("+86 138..." or "0086 138..."), or null when it has none. */
export function codeIn(text: string | null | undefined): PhoneCode | null {
  const s = (text ?? "").normalize("NFKC").trim().replace(/^00(?=[1-9])/, "+");
  if (!s.startsWith("+")) return null;
  const d = s.replace(/\D/g, "");
  return d.startsWith("1") ? "1" : d.startsWith("86") ? "86" : d.startsWith("91") ? "91" : "other";
}

/** What was typed, read with the chosen country code. A number that starts with its own + is read by that one. */
export function readPhone(text: string | null | undefined, chosen: PhoneCode = "1"): PhoneRead {
  const s = (text ?? "").normalize("NFKC").trim().replace(/^00(?=[1-9])/, "+"), own = codeIn(s), code = own ?? chosen;
  const no = (why: PhoneWhy): PhoneRead => ({ ok: false, why, code });
  const plain = /^\+?[\d\s().\-‐‑–]+$/.test(s);   // digits and the usual separators: no words, no extension
  let d = s.replace(/\D/g, "");
  if (code === "other") {
    // "+44 (0)20 ...": the 0 in brackets is not dialled with a country code
    const t = s.replace(/\(0\)/g, " ");
    d = t.replace(/\D/g, "");
    return plain && own && /^[1-9]\d{7,14}$/.test(d) ? { ok: true, value: `+${t.replace(/\D+/g, " ").trim()}`, code } : no("other");
  }
  if (own) d = d.slice(code.length);
  if (code === "1") {
    // "1 617 555 0123" and "1 (617) 555-0123" are written the US way; the same eleven digits in a row, or as 3-4-4, may be a Chinese mobile
    // number: which one it is cannot be told, so the user is asked
    if (!own && CN_MOBILE.test(d) && !/^1\D+\d{3}\D+\d{3}\D+\d{4}$/.test(s)) return no(plain && US_NUMBER.test(d.slice(1)) ? "either" : "looks_cn");
    if (!own && d.length === 11 && d.startsWith("1")) d = d.slice(1);
    return plain && US_NUMBER.test(d) ? { ok: true, value: `+1 ${groups(d, [3, 3, 4])}`, code } : no("us");
  }
  if (code === "86") {
    if (!own && d.length === 13 && d.startsWith("86")) d = d.slice(2);
    return plain && CN_MOBILE.test(d) ? { ok: true, value: `+86 ${groups(d, [3, 4, 4])}`, code } : no("cn");
  }
  if (!own && d.length === 12 && d.startsWith("91")) d = d.slice(2);
  return plain && /^[2-9]\d{9}$/.test(d) ? { ok: true, value: `+91 ${groups(d, [5, 5])}`, code } : no("in");
}

/** What the box beside the country code dropdown shows: a number that is written the app's way, under its own country code, without
 *  that code (the dropdown says it). Anything else, and everything under "other", as it is. What is stored is not changed by this. */
export function shownPhone(value: string, code: PhoneCode): string {
  if (code === "other" || codeIn(value) !== code) return value;
  const r = readPhone(value);
  return r.ok && r.value === value ? value.slice(code.length + 2) : value;
}

/** The two readings of eleven digits that are "either": the US one and the Chinese one. */
export function bothWays(text: string): { code: PhoneCode; value: string }[] {
  const d = text.normalize("NFKC").replace(/\D/g, "");
  return [readPhone(d.slice(1), "1"), readPhone(d, "86")].flatMap((r) => (r.ok ? [{ code: r.code, value: r.value }] : []));
}

/** A number on file, for the hint beside it: fine as it is, one that a click can put right (`fix`), or one the user has to look at.
 *  A number without a country code is read as a US one, and the user sees the result before anything is saved. */
export function phoneOnFile(text: string | null | undefined): { state: "ok" } | { state: "fix"; value: string } | { state: "bad"; why: PhoneWhy } {
  const s = (text ?? "").trim();
  if (!s) return { state: "ok" };
  const r = readPhone(s);
  if (r.ok) return r.value === s ? { state: "ok" } : { state: "fix", value: r.value };
  // eleven digits that could be a US number as well ("either") are left to the user
  const cn = r.why === "looks_cn" ? readPhone(s, "86") : null;
  return cn?.ok ? { state: "fix", value: cn.value } : { state: "bad", why: r.why };
}

export const PHONE_WHY: Record<PhoneWhy, { zh: string; en: string }> = {
  us: { zh: "美国号码要 10 位，比如 617 555 0123。区号和中间三位都不能以 0 或 1 开头。", en: "A US number has 10 digits, for example 617 555 0123. The area code and the next three digits cannot start with 0 or 1." },
  looks_cn: { zh: "这像是中国手机号。", en: "This looks like a Chinese mobile number." },
  either: { zh: "这 11 位有两种读法，选对的那个：", en: "These 11 digits can be read two ways. Pick the right one:" },
  cn: { zh: "中国手机号要 11 位，以 1 开头，比如 138 0013 8000。", en: "A Chinese mobile number has 11 digits and starts with 1, for example 138 0013 8000." },
  in: { zh: "印度号码要 10 位，比如 98765 43210。", en: "An Indian number has 10 digits, for example 98765 43210." },
  other: { zh: "其他国家的号码要写上 + 和国家码，一共 8 到 15 位数字，比如 +44 20 7946 0958。", en: "For another country, write + and the country code, 8 to 15 digits in all, for example +44 20 7946 0958." },
};
