import "server-only";
import fs from "node:fs";
import path from "node:path";
import { DEV_DIR, q } from "../db";
import { buildIndex, indexIsUsable, INDEX_FILE, scan, type PiiIndex } from "./pii-core.mjs";

// The user's personal information as salted fingerprints in the data folder (pii-core.mjs says what is kept and what
// is looked for). Rebuilt when the profile, the facts or the written answers change (checked every 30 seconds and
// after every write the AI makes), so the Claude Code hook and the web app's own outbound door compare against
// the same file.
const FILE = path.join(DEV_DIR, INDEX_FILE);
const g = globalThis as unknown as { __pii?: { sig: string; index: PiiIndex | null; mtime: number } };
const st = (g.__pii ??= { sig: "", index: null, mtime: 0 });

/** Rebuild the index when what it is built from changed. Never throws. */
export async function refreshPii(force = false): Promise<boolean> {
  try {
    const sig = JSON.stringify((await q(`select (select max(updated_at)::text from profiles) as p, (select count(*)::text || ':' || coalesce(max(updated_at)::text, '') from facts) as f,
                                                (select max(updated_at)::text from packs) as k, (select count(*)::text from form_drafts) as d`))[0]);
    if (!force && sig === st.sig && fs.existsSync(FILE)) return false;
    const profiles = await q<{ display_name: string | null; visa_status: string | null; resume_header: Record<string, string> | null }>("select display_name, visa_status, resume_header from profiles");
    const facts = await q<{ content: Record<string, unknown> }>("select content from facts");
    const packs = await q<{ answers: { value?: unknown }[] }>("select answers from packs");
    const drafts = await q<{ answers: { answer?: unknown }[] }>("select answers from form_drafts");
    const old = readIndexFile();
    const idx = buildIndex({
      salt: old?.salt,   // the same salt keeps the file stable between rebuilds
      names: profiles.flatMap((p) => [p.display_name ?? "", p.resume_header?.name ?? ""]),
      emails: profiles.map((p) => p.resume_header?.email ?? ""),
      phones: profiles.map((p) => p.resume_header?.phone ?? ""),
      urls: profiles.flatMap((p) => [p.resume_header?.linkedin ?? "", p.resume_header?.website ?? ""]),
      passages: facts.flatMap((f) => [f.content.statement, f.content.quote, f.content.en].filter((x): x is string => typeof x === "string")),
      answers: [...packs.flatMap((p) => (p.answers ?? []).map((a) => a.value)), ...drafts.flatMap((d) => (d.answers ?? []).map((a) => a.answer))].filter((x): x is string => typeof x === "string"),
    });
    fs.mkdirSync(DEV_DIR, { recursive: true, mode: 0o700 });
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(idx), { mode: 0o600 });
    fs.renameSync(tmp, FILE);
    st.sig = sig; st.index = idx; st.mtime = 0;
    return true;
  } catch (e) {
    console.error("personal-information index not rebuilt", (e as Error).message);
    return false;
  }
}

function readIndexFile(): PiiIndex | null {
  try { const x = JSON.parse(fs.readFileSync(FILE, "utf8")); return indexIsUsable(x) ? x : null; } catch { return null; }
}

/** The index, read again only when the file changed. */
export function loadPii(): PiiIndex | null {
  try {
    const m = fs.statSync(FILE).mtimeMs;
    if (m !== st.mtime) { st.index = readIndexFile(); st.mtime = m; }
  } catch { st.index = null; }
  return st.index;
}

/** The kinds of personal information in this text (never the values). */
export const piiKinds = (text: string): string[] => scan(text, loadPii());
