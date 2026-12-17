// Finding the user's personal information in text that is about to leave this computer. Plain Node, no imports
// from the project: the web app (lib/guard/outbound.ts) and the Claude Code hook (tools/ai-guard-hook.mjs) use the
// same code.
//
// The index file (data folder, mode 0600) holds only salted fingerprints, never the values: the fingerprint is
// HMAC-SHA256(salt, kind + value) cut to 12 bytes. The values themselves are not in the file, but this is not secrecy:
// the salt has to be in the same file (the hook needs it), and the file is readable by the same user. A program of that
// user can therefore TEST a guess (an email, a phone number, a name) against it, and with a small, structured value
// such as a phone number can find it by trying all of them. What the file does is keep the values out of a plain
// text search, a backup or a screenshot; it does not hide them from a program that runs as the user.
//
// What is looked for (the same text is looked at in its URL-decoded form too):
//   email     an address, exactly as the user wrote it
//   phone     the last ten digits (or all, from seven) of a number, any separators
//   url       the user's own profile or site: host, host/first-folder, host/first/second
//   name      the whole name, in either order, as consecutive words (accents and case ignored)
//   passage   eight consecutive words of any fact the user gave, or of an answer written for them
//   whole     a short answer of three to seven words, as a whole
// A school or a company name alone is never looked for. A city alone is not either. One word of a name, a short
// answer of one or two words ("Yes", "Asian") are not: they would stop ordinary searches.
// The user's visa status and sponsorship answer are NOT looked for: they are a handful of fixed words ("f1_opt", "yes"),
// so a fingerprint of them would be guessable at once and would stop ordinary searches about visas. They are kept
// out of the AI's reach instead (`profile get` shows only whether they are filled in; lib/guard/fields.ts).
// Not found: the same information rewritten, translated, split up or encoded. That is said in the README.
import crypto from "node:crypto";

export const INDEX_FILE = "pii-index.json";
export const SHINGLE = 8;
const SHORTEST_WHOLE = 3;

const fp = (salt, kind, value) => crypto.createHmac("sha256", salt).update(`${kind}\0${value}`).digest("hex").slice(0, 24);
const fold = (s) => String(s ?? "").normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
const words = (s) => fold(s).match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) ?? [];

const EMAIL = /[a-z0-9._%+'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/g;
const PHONE = /\+?\d[\d\s().-]{5,}\d/g;
const URLISH = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s"'<>)\]\\,;]*)?/g;

const emailKey = (e) => fold(e).trim();
const phoneKeys = (digits) => (digits.length >= 10 ? [digits.slice(-10)] : digits.length >= 7 ? [digits] : []);
/** host, host/first, host/first/second of a link, lower case, no scheme, no www, no query. */
function urlKeys(raw) {
  const t = fold(raw).trim().replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^www\./, "").split(/[?#]/)[0].replace(/\/+$/, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/.test(t)) return [];
  const parts = t.split("/");
  return parts.map((_, i) => parts.slice(0, i + 1).join("/")).slice(0, 3);
}

/** Build the index from what the user typed. Every list is optional. */
export function buildIndex({ salt = crypto.randomBytes(16).toString("hex"), names = [], emails = [], phones = [], urls = [], passages = [], answers = [] } = {}) {
  const h = { email: new Set(), phone: new Set(), url: new Set(), name: new Set(), passage: new Set(), whole: new Set() };
  const nameLens = new Set(), wholeLens = new Set();
  for (const e of emails) if (typeof e === "string" && e.includes("@")) h.email.add(fp(salt, "email", emailKey(e)));
  for (const p of phones) if (typeof p === "string") for (const k of phoneKeys(p.replace(/\D/g, ""))) h.phone.add(fp(salt, "phone", k));
  for (const u of urls) if (typeof u === "string") { const ks = urlKeys(u); if (ks.length) h.url.add(fp(salt, "url", ks[ks.length - 1])); }
  for (const n of names) {
    const w = words(n);
    if (w.length < 2 || w.length > 6) continue;
    h.name.add(fp(salt, "name", w.join(" ")));
    nameLens.add(w.length);
    if (w.length === 2) h.name.add(fp(salt, "name", `${w[1]} ${w[0]}`));
  }
  for (const t of [...passages, ...answers]) {
    const w = words(t);
    if (w.length >= SHINGLE) for (let i = 0; i + SHINGLE <= w.length; i++) h.passage.add(fp(salt, "passage", w.slice(i, i + SHINGLE).join(" ")));
    else if (w.length >= SHORTEST_WHOLE) { h.whole.add(fp(salt, "whole", w.join(" "))); wholeLens.add(w.length); }
  }
  const lists = Object.fromEntries(Object.entries(h).map(([k, v]) => [k, [...v].sort()]));
  return { v: 1, salt, built_at: new Date().toISOString(), name_lens: [...nameLens].sort(), whole_lens: [...wholeLens].sort(), h: lists };
}

export function emptyIndex() { return buildIndex({}); }
export const indexIsUsable = (x) => !!x && x.v === 1 && typeof x.salt === "string" && !!x.h;

/** Which kinds of personal information the text holds: a list of kinds (never the values), empty when none. */
export function scan(text, index) {
  if (!indexIsUsable(index) || typeof text !== "string" || !text) return [];
  const forms = [text];
  try { const d = decodeURIComponent(text.replace(/\+/g, "%20")); if (d !== text) forms.push(d); } catch { /* not encoded */ }
  const salt = index.salt;
  const set = Object.fromEntries(Object.entries(index.h).map(([k, v]) => [k, new Set(v)]));
  const hit = new Set();
  for (const f of forms) {
    const low = fold(f);
    if (set.email.size) for (const m of low.match(EMAIL) ?? []) if (set.email.has(fp(salt, "email", m))) hit.add("email");
    if (set.phone.size) for (const m of f.match(PHONE) ?? []) for (const k of phoneKeys(m.replace(/\D/g, ""))) if (set.phone.has(fp(salt, "phone", k))) hit.add("phone");
    if (set.url.size) for (const m of low.match(URLISH) ?? []) for (const k of urlKeys(m)) if (set.url.has(fp(salt, "url", k))) hit.add("url");
    const w = words(f);
    if (set.name.size) for (const n of index.name_lens ?? []) for (let i = 0; i + n <= w.length; i++) if (set.name.has(fp(salt, "name", w.slice(i, i + n).join(" ")))) hit.add("name");
    if (set.passage.size) for (let i = 0; i + SHINGLE <= w.length; i++) if (set.passage.has(fp(salt, "passage", w.slice(i, i + SHINGLE).join(" ")))) { hit.add("passage"); break; }
    if (set.whole.size) for (const n of index.whole_lens ?? []) for (let i = 0; i + n <= w.length; i++) if (set.whole.has(fp(salt, "whole", w.slice(i, i + n).join(" ")))) hit.add("answer");
  }
  return [...hit].sort();
}
