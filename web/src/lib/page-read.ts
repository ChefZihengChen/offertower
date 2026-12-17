// Reading a job posting from any web page, and guessing company and title from pasted text. Plain functions with no
// alias imports, so a plain Node test can load them (no network is needed to test the guard or the extraction).
// Everything read here is someone else's text: it is stored and shown, never executed, never followed.
import dns from "node:dns/promises";
import net from "node:net";
import { isLinkedInHost, isLinkedInUrl } from "./linkedin.mjs";
import { outbound } from "./guard/outbound.ts";

export type PageRead = { company: string; title: string; url: string; location: string | null; jd_text: string; pay: string | null };

const NAMED: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", ndash: "–", mdash: "—", bull: "•", hellip: "…", rsquo: "’", lsquo: "‘",
  ldquo: "“", rdquo: "”", copy: "©", reg: "®", trade: "™", middot: "·", eacute: "é", egrave: "è", aacute: "á", uuml: "ü", ouml: "ö", auml: "ä", ntilde: "ñ", euro: "€", pound: "£", times: "×" };
/** &amp; &#8226; &#x2022; &bull; and the other common entities, decoded once. */
export const decodeEntities = (h: string) => h.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,8}));/g, (m, d, x, n) => {
  if (n) return NAMED[n] ?? m;
  const c = d ? Number(d) : parseInt(x, 16);
  try { return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m; } catch { return m; }
});
// the tag pattern stops at the next "<", so a run of stray "<" costs linear time, not quadratic
export const strip = (h: string) => decodeEntities(h.replace(/<\/(p|li|h\d|div|br)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<[a-zA-Z/!][^<>]*>/g, " "))
  .replace(/[ \t ]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
const unescapeHtml = (h: string) => h.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

// ---------- the address guard (SSRF) ----------

function v4Blocked(ip: string): boolean {
  const [a, b, c] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19)) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}
const v4of = (hi: number, lo: number) => [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");

/** The eight 16-bit groups of an IPv6 address (with "::" and a trailing dotted IPv4 expanded). */
function v6groups(ip: string): number[] | null {
  let s = ip;
  const dot = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dot) { const [a, b, c, d] = dot[2].split(".").map(Number); s = `${dot[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`; }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const g = [...head, ...Array(fill).fill("0"), ...tail].map((x) => parseInt(x, 16));
  return g.length === 8 && g.every((n) => n >= 0 && n <= 0xffff) ? g : null;
}

/** True when an IP address must never be requested: loopback, private, link-local, unique-local, CGNAT, unspecified,
 *  reserved, and IPv6 forms that carry an IPv4 address (mapped, compatible, NAT64, 6to4), judged by that IPv4 address. */
export function blockedAddress(addr: string): boolean {
  const ip = addr.replace(/^\[|\]$/g, "").toLowerCase().split("%")[0];
  const kind = net.isIP(ip);
  if (kind === 4) return v4Blocked(ip);
  if (kind !== 6) return true;   // not an address we understand: refuse
  const g = v6groups(ip);
  if (!g) return true;
  const zero = (from: number, to: number) => g.slice(from, to).every((n) => n === 0);
  if (zero(0, 6)) return v4Blocked(v4of(g[6], g[7]));                         // ::/96 (also :: and ::1)
  if (zero(0, 5) && g[5] === 0xffff) return v4Blocked(v4of(g[6], g[7]));      // ::ffff:0:0/96 mapped
  if (zero(0, 4) && g[4] === 0xffff && g[5] === 0) return v4Blocked(v4of(g[6], g[7]));   // ::ffff:0:0:0/96 SIIT
  if (g[0] === 0x64 && g[1] === 0xff9b) return g[2] !== 0 || !zero(2, 6) ? true : v4Blocked(v4of(g[6], g[7]));   // NAT64 (local-use /48 refused)
  if (g[0] === 0x2002) return v4Blocked(v4of(g[1], g[2]));                    // 6to4
  if (g[0] === 0x2001 && g[1] === 0) return true;                             // Teredo
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;  // link-local, site-local
  if ((g[0] & 0xfe00) === 0xfc00) return true;                                // unique-local
  if ((g[0] & 0xff00) === 0xff00) return true;                                // multicast
  return false;
}

/** True when a host name must never be requested, whatever it resolves to. */
export function blockedHostName(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  return !h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal");
}

type Lookup = (host: string) => Promise<{ address: string }[]>;
const realLookup: Lookup = (host) => dns.lookup(host, { all: true });

/** The URL when it may be requested (http or https, a public host, every address it resolves to public); else null.
 *  Known limit: the name is resolved here and again by the request itself, so a hostile DNS server could change its answer between
 *  the two (DNS rebinding). Accepted for a single-user local tool. */
export async function safeUrl(raw: string, lookup: Lookup = realLookup): Promise<URL | null> {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  const host = u.hostname;
  if (blockedHostName(host)) return null;
  if (net.isIP(host.replace(/^\[|\]$/g, ""))) return blockedAddress(host) ? null : u;
  try {
    const all = await lookup(host);
    if (!all.length || all.some((a) => blockedAddress(a.address))) return null;
  } catch { return null; }
  return u;
}

const MAX_BYTES = 2 * 1024 * 1024;
// Said as it is: the name of this program (as pipeline/common.py does), not a browser's.
export const UA = "open-jobhunt/1.0 (+https://github.com; reads one job page the user pasted)";

export { isLinkedInHost, isLinkedInUrl };

/** The page's HTML, or null; { linkedin: true } when the address (or where it leads) is LinkedIn, which is not requested.
 *  Redirects are followed by hand, up to 3 hops, and every hop passes the guard again. */
export async function fetchHtml(raw: string, lookup: Lookup = realLookup): Promise<{ html: string; url: string } | { linkedin: true } | null> {
  let cur = raw;
  for (let hop = 0; hop <= 3; hop++) {
    const u = await safeUrl(cur, lookup);
    if (!u) return null;
    if (isLinkedInHost(u.hostname)) return { linkedin: true };
    let r: Response;
    try {
      r = await outbound("page-read", u, { headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml" }, redirect: "manual", signal: AbortSignal.timeout(12000) });
    } catch { return null; }
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get("location");
      if (!loc) return null;
      try { cur = new URL(loc, u).toString(); } catch { return null; }
      continue;
    }
    if (!r.ok || !r.body) return null;
    const type = r.headers.get("content-type") ?? "";
    if (type && !/html|xml|text\/plain/i.test(type)) return null;
    const reader = r.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (total < MAX_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.length;
      }
    } catch { return null; } finally { reader.cancel().catch(() => {}); }
    return { html: new TextDecoder("utf-8").decode(Buffer.concat(chunks)).slice(0, MAX_BYTES), url: u.toString() };
  }
  return null;
}

// ---------- reading the posting out of the HTML ----------

type J = Record<string, unknown>;
const isObj = (v: unknown): v is J => !!v && typeof v === "object" && !Array.isArray(v);
const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function jobNodes(v: unknown, out: J[] = []): J[] {
  if (Array.isArray(v)) v.forEach((x) => jobNodes(x, out));
  else if (isObj(v)) {
    const t = v["@type"];
    if (t === "JobPosting" || (Array.isArray(t) && t.includes("JobPosting"))) out.push(v);
    if (v["@graph"]) jobNodes(v["@graph"], out);
  }
  return out;
}

function payText(b: unknown): string | null {
  if (!isObj(b)) return null;
  const val = isObj(b.value) ? b.value : b;
  const num = (x: unknown) => (typeof x === "number" ? x : typeof x === "string" && x.trim() && !isNaN(Number(x)) ? Number(x) : null);
  const lo = num(val.minValue) ?? num(val.value), hi = num(val.maxValue);
  if (lo == null) return null;
  const cur = s(b.currency).toUpperCase();
  const mark = !cur || cur === "USD" ? "USD$" : cur === "EUR" ? "€" : cur === "GBP" ? "£" : `${cur}$`;
  const f = (n: number) => `${mark}${n.toLocaleString("en-US")}`;
  const unit = s(val.unitText).toUpperCase();
  const per = unit === "HOUR" ? "per hour" : unit === "MONTH" ? "per month" : unit === "WEEK" ? "per week" : unit === "YEAR" ? "per year" : "";
  return `${hi != null && hi !== lo ? `${f(lo)} - ${f(hi)}` : f(lo)} ${per}`.trim();
}

function locationText(j: J): string | null {
  const parts: string[] = [];
  for (const l of Array.isArray(j.jobLocation) ? j.jobLocation : [j.jobLocation]) {
    const a = isObj(l) && isObj(l.address) ? l.address : null;
    const p = a ? [s(a.addressLocality), s(a.addressRegion)].filter(Boolean).join(", ") : "";
    if (p) parts.push(p);
  }
  if (s(j.jobLocationType).toUpperCase() === "TELECOMMUTE") parts.push("Remote");
  return parts.length ? parts.join("; ").slice(0, 160) : null;
}

const MAX_HTML = 1024 * 1024;
const lower = (s: string) => s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));   // same length as the input

/** Blocks <tag ...>inner</tag> in one pass. A block with no closing tag runs to the end, and since no later one can close
 *  either, the scan stops there: linear time whatever the input. */
function blocks(html: string, lo: string, tag: string): { attrs: string; inner: string; start: number; end: number }[] {
  const out: { attrs: string; inner: string; start: number; end: number }[] = [];
  let i = 0;
  while ((i = lo.indexOf(`<${tag}`, i)) >= 0) {
    const after = lo[i + tag.length + 1];
    if (after !== ">" && after !== " " && after !== "\n" && after !== "\t" && after !== "/") { i += tag.length + 1; continue; }
    const gt = lo.indexOf(">", i);
    if (gt < 0) break;
    const close = lo.indexOf(`</${tag}`, gt);
    if (close < 0) { out.push({ attrs: html.slice(i + tag.length + 1, gt), inner: html.slice(gt + 1), start: i, end: html.length }); break; }
    const end = lo.indexOf(">", close);
    out.push({ attrs: html.slice(i + tag.length + 1, gt), inner: html.slice(gt + 1, close), start: i, end: end < 0 ? html.length : end + 1 });
    i = end < 0 ? html.length : end + 1;
  }
  return out;
}
const without = (html: string, lo: string, tag: string) => {
  let out = "", last = 0;
  for (const b of blocks(html, lo, tag)) { out += html.slice(last, b.start) + " "; last = b.end; }
  return out + html.slice(last);
};
const cut = (html: string, open: string, close: string) => {   // comments
  let out = "", i = 0;
  for (;;) {
    const a = html.indexOf(open, i);
    if (a < 0) break;
    const z = html.indexOf(close, a + open.length);
    out += html.slice(i, a) + " ";
    if (z < 0) return out;
    i = z + close.length;
  }
  return out + html.slice(i);
};

/** One <meta property|name=key content=...> value; tags are found by scanning, never by a backtracking pattern. */
function meta(html: string, lo: string, key: string): string {
  let i = 0, gt = -1;
  while ((i = lo.indexOf("<meta", i)) >= 0) {
    if (gt < i) { gt = lo.indexOf(">", i); if (gt < 0) break; }   // looked up once per ">", not once per "<meta"
    if (gt - i > 1500) { i += 5; continue; }
    const tag = html.slice(i, gt);
    if (new RegExp(`(?:property|name)=["']${key}["']`, "i").test(tag)) return decodeEntities(tag.match(/content=["']([^"']{0,500})["']/i)?.[1] ?? "").trim();
    i = gt;
  }
  return "";
}

const SEP = /\s+[|\-–—·]\s+/;
/** "Title - Company | Site", "Title at Company", "Title | Company": the title and, when it is there, the employer. */
export function splitTitle(raw: string): { title: string; company: string } {
  const r = raw.replace(/\s+/g, " ").trim();
  const at = r.match(/^(.{3,120}?)\s+at\s+(.{2,60}?)(?:\s+[|\-–—·]\s+.*)?$/i);
  if (at) return { title: at[1].trim(), company: at[2].trim() };
  const parts = r.split(SEP).map((x) => x.trim()).filter(Boolean);
  return { title: parts[0] ?? r, company: parts.length >= 2 && !/^(careers?|jobs?|apply|home)$/i.test(parts[1]) ? parts[1] : "" };
}

/** What a page says about its posting: the JSON-LD JobPosting when it has one, else the page's own title and visible text. */
export function extractPosting(htmlIn: string, url: string): PageRead {
  const html = htmlIn.slice(0, MAX_HTML), lo = lower(html);
  for (const b of blocks(html, lo, "script")) {
    if (!/ld\+json/i.test(b.attrs)) continue;
    let data: unknown;
    try { data = JSON.parse(b.inner.trim()); } catch { continue; }
    const j = jobNodes(data)[0];
    if (!j) continue;
    const raw = s(j.description);
    const jd = strip(/&lt;\w/.test(raw) ? unescapeHtml(raw) : raw);
    if (!jd) continue;
    const org = j.hiringOrganization;
    const company = isObj(org) ? s(org.name) : s(org);
    return { company, title: s(j.title) || s(j.name), url, location: locationText(j), jd_text: jd, pay: payText(j.baseSalary) };
  }
  const rawTitle = meta(html, lo, "og:title") || strip(blocks(html, lo, "title")[0]?.inner ?? "");
  const sp = splitTitle(rawTitle);
  const company = sp.company || meta(html, lo, "og:site_name");
  let body = cut(html, "<!--", "-->");
  for (const tag of ["script", "style", "noscript", "svg", "nav", "header", "footer", "form"]) body = without(body, lower(body), tag);
  const lb = lower(body);
  const part = blocks(body, lb, "main")[0]?.inner ?? blocks(body, lb, "article")[0]?.inner ?? blocks(body, lb, "body")[0]?.inner ?? body;
  return { company, title: sp.title, url, location: null, jd_text: strip(part), pay: null };
}
