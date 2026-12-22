// What may be kept of a tool's own error words when an AI run fails (table ai_run_note). Rather too little than too much:
// what is recognised is replaced by a mark, what still looks personal or like the question or the answer is not kept at all.
// Plain functions: a test runs them with plain Node.
import { looksLikeKey } from "./key-shape.ts";

export type ErrorState = "saved" | "none" | "withheld" | "unchecked";
export type FailNote = { state: ErrorState; error: string | null; removed: string[] };
/** The user's own words and names that must never be in the record. */
export type Known = { companies: string[]; titles: string[]; names: string[]; content: string[] };

export const MAX_ERROR = 600;

const GENERIC = new Set(["the", "software", "labs", "data", "technologies", "technology", "group", "global", "company", "systems", "solutions", "financial", "health", "digital", "first", "united", "american", "national"]);
/** A company as it may be written: the whole name, without its legal ending, and its first word when that is a name of its own. */
function companyForms(name: string): string[] {
  const whole = name.trim();
  const short = whole.replace(/[\s,]+(?:inc|llc|ltd|corp|corporation|co|gmbh|plc)\.?$/i, "");
  const first = short.split(/\s+/)[0];
  return [whole, short, ...(first.length >= 4 && !GENERIC.has(first.toLowerCase()) ? [first] : [])];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function scrub(raw: string, known: Known): { text: string; removed: string[] } {
  const removed = new Set<string>();
  let text = raw;
  const take = (re: RegExp, kind: string, when: (m: string) => boolean = () => true) => {
    text = text.replace(re, (m) => { if (!when(m)) return m; removed.add(kind); return `[[${kind}]]`; });
  };
  // the user's own words first (the longest first, so that a whole name is not left half), before the patterns cut them up
  const words = (list: string[], kind: string, min: number) => {
    for (const w of [...new Set(list.map((x) => x.trim()).filter((x) => x.length >= min))].sort((a, b) => b.length - a.length))
      take(new RegExp(`${/^[A-Za-z0-9]/.test(w) ? "(?<![A-Za-z0-9])" : ""}${escape(w)}${/[A-Za-z0-9]$/.test(w) ? "(?![A-Za-z0-9])" : ""}`, "gi"), kind);
  };
  take(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "key");
  take(/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, "key");
  take(/[A-Za-z0-9_-]{16,}/g, "key", (m) => looksLikeKey(m) || /^(?:sk|pk|rk|ghp|gho|xox[abprs]|AIza|AKIA)[-_A-Za-z0-9]/.test(m) || m.split(/[-_]/).some((p) => p.length >= 16 && /\d/.test(p) && /[A-Za-z]/.test(p)));
  take(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, "email");
  take(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)\]]+/gi, "url");
  // a path to the end of its line or quote: a user name may hold spaces
  take(/(?:~|\$HOME)?\/(?:Users|home|private|var|tmp|Volumes|opt|Applications|Library)\/[^\n"'<>|:]*/g, "path");
  take(/~\/[^\n"'<>|:]*/g, "path");
  take(/[A-Za-z]:\\[^\n"'<>|]*/g, "path");
  take(/(?<![A-Za-z0-9\]])(?:\/[A-Za-z0-9._@-]+){2,}\/?/g, "path");
  take(/\b(?:[a-z0-9-]+\.)+(?:com|org|net|io|ai|edu|gov|co|dev|app|me|cn|uk|ca|us)\b(?:\/[^\s"'<>)\]]*)?/gi, "url");
  take(/\+?\(?\d[\d\s().-]{5,}\d/g, "phone", (m) => !/^\d{4}-\d{2}-\d{2}/.test(m) && m.replace(/\D/g, "").length >= 7);
  words(known.content, "content", 6);
  words(known.companies.flatMap(companyForms), "company", 2);
  words(known.titles.flatMap((t) => [t, t.split(/\s*[(,|]|\s[-–]\s/)[0]]), "title", 4);
  // two characters: most Chinese given names and surnames (王伟, Li, Wu); a Latin one only as a word of its own
  words(known.names, "name", 2);
  return { text, removed: [...removed].sort() };
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ");
const HAN = /[㐀-鿿]/;
/** Does the error repeat a piece of what was asked or answered? (24 characters in a row; 10 where there is Chinese.) */
export function echoes(error: string, asked: string[]): boolean {
  const e = norm(error);
  // what was asked is often JSON, where a line break inside a text is written \n
  const sources = asked.map((a) => norm(a.replace(/\\[ntr]/g, " ").replace(/\\"/g, "\"")));
  for (let i = 0; i < e.length; i++) {
    const short = e.slice(i, i + 10), long = e.slice(i, i + 24);
    const piece = short.length === 10 && HAN.test(short) ? short : long.length === 24 ? long : null;
    if (piece && sources.some((s) => s.includes(piece))) return true;
  }
  return false;
}

/** At most MAX_ERROR characters: the beginning and the end (a tool says what went wrong in one of the two). */
export const clip = (s: string) => (s.length <= MAX_ERROR ? s : `${s.slice(0, 300)} … ${s.slice(-(MAX_ERROR - 303))}`);

/** check: the kinds of personal information a text holds (lib/guard/pii.ts), null when that cannot be told now. */
export async function failNote(detail: string | null | undefined, o: { known: () => Promise<Known>; asked?: string[]; check?: (text: string) => Promise<string[] | null> }): Promise<FailNote> {
  const raw = (detail ?? "").slice(-20_000).replace(/[^\P{Cc}\n]+/gu, " ").trim();
  if (!raw) return { state: "none", error: null, removed: [] };
  const not: FailNote = { state: "unchecked", error: null, removed: [] };
  try {
    if (!o.check) return not;
    const { text, removed } = scrub(raw, await o.known());
    const left = await o.check(text);
    if (left === null) return not;
    const still = [...left.map((k) => k.replace(/[^a-z_]/g, "")), ...(echoes(text, o.asked ?? []) ? ["content"] : [])];
    if (still.length) return { state: "withheld", error: null, removed: [...new Set([...removed, ...still])].sort() };
    return { state: "saved", error: clip(text), removed };
  } catch {
    return not;
  }
}
