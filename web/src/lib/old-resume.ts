import "server-only";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

// The old resume the user hands in on the onboarding page (a file, or pasted text), kept for their own AI to read when they say "start".
// It is written into the project's .oj/ folder (never committed: .gitignore), next to the AI's own drafts: the AI may read there, never in
// web/.devdata. The file keeps no name of the user's (old-resume.pdf, old-resume.txt). Next to a PDF or a Word file a plain-text copy is made
// when this computer can read it (macOS reads PDFs with its own PDFKit; a .docx is unzipped here), because not every AI tool reads PDFs.
// Nothing here goes online, and nothing is logged but the kind of file.
//
// For the tests: OJ_UPLOAD_DIR puts the folder somewhere else (OJ_DATA_DIR alone puts it inside that folder).

export const MAX_BYTES = 5 * 1024 * 1024;
export const MAX_TEXT = 60_000;
export const KINDS = ["pdf", "docx", "txt", "md"] as const;
export type Kind = (typeof KINDS)[number];

const ROOT = path.resolve(process.cwd(), "..");
// a test points OJ_DATA_DIR at a temporary folder: then nothing is read from or written to the user's own .oj either
export const uploadDir = () => (process.env.OJ_UPLOAD_DIR ? path.resolve(process.env.OJ_UPLOAD_DIR)
  : process.env.OJ_DATA_DIR ? path.join(path.resolve(process.env.OJ_DATA_DIR), "oj-upload") : path.join(ROOT, ".oj"));
const BASE = "old-resume";

/** The kind of a file by its name and first bytes (a PDF starts with %PDF, a .docx is a zip), or null when it is none of the four. */
export function kindOf(name: string, head: Uint8Array): Kind | null {
  const ext = (name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "") as string;
  const pdf = head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46;
  const zip = head[0] === 0x50 && head[1] === 0x4b;
  if (ext === "pdf") return pdf ? "pdf" : null;
  if (ext === "docx") return zip ? "docx" : null;
  if (ext === "txt" || ext === "md") return pdf || zip ? null : ext;
  return null;
}

/** The text of word/document.xml in a .docx: one line per paragraph, tabs and breaks kept, nothing else. Null when it cannot be read. */
export function docxText(buf: Buffer): string | null {
  try {
    // the end of the central directory: its offset and the number of entries tell where the file list is
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) return null;
    const count = buf.readUInt16LE(eocd + 10);
    let at = buf.readUInt32LE(eocd + 16);
    for (let n = 0; n < count; n++) {
      if (buf.readUInt32LE(at) !== 0x02014b50) return null;
      const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20), nameLen = buf.readUInt16LE(at + 28);
      const extra = buf.readUInt16LE(at + 30), comment = buf.readUInt16LE(at + 32), local = buf.readUInt32LE(at + 42);
      const name = buf.toString("utf8", at + 46, at + 46 + nameLen);
      at += 46 + nameLen + extra + comment;
      if (name !== "word/document.xml") continue;
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const raw = buf.subarray(start, start + size);
      const xml = (method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: 8 * 1024 * 1024 }) : null)?.toString("utf8");
      if (!xml) return null;
      const text = xml.replace(/<w:tab\/>/g, "\t").replace(/<w:br[^>]*\/>/g, "\n").replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "")
        .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
      return tidy(text);
    }
    return null;
  } catch {
    return null;
  }
}

const tidy = (s: string) => s.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_TEXT);

// macOS's own PDFKit, through JavaScript for Automation: the path is an argument, never part of the script.
const PDFKIT = 'function run(argv){ObjC.import("PDFKit");var d=$.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));return d&&d.string?ObjC.unwrap(d.string):""}';

/** The text of a PDF as this computer can read it: macOS's PDFKit, or pdftotext where it is installed. Null when neither works (a scanned
 *  PDF has no text either): the AI then reads the PDF itself, or asks the user to paste the text. */
function pdfText(file: string): Promise<string | null> {
  const run = (cmd: string, args: string[]) => new Promise<string | null>((done) => {
    execFile(cmd, args, { timeout: 20_000, maxBuffer: 4 * 1024 * 1024, env: { PATH: process.env.PATH ?? "/usr/bin:/bin" } as unknown as NodeJS.ProcessEnv, encoding: "utf8" }, (err: Error | null, out: string) => done(err ? null : String(out)));
  });
  return (async () => {
    const got = (process.platform === "darwin" ? await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", PDFKIT, file]) : null) ?? await run("pdftotext", ["-layout", "-enc", "UTF-8", file, "-"]);
    const t = got ? tidy(got) : "";
    return t.length >= 40 ? t : null;
  })();
}

export type OldResume = { kind: Kind | "pasted"; file: string; text_file: string | null; bytes: number; at: string };

/** What is kept now: the file, and its text copy when there is one, as paths the AI can open (from the project folder when they are in it). */
export function oldResume(): OldResume | null {
  const dir = uploadDir();
  let meta: { kind?: string; at?: string } = {};
  try { meta = JSON.parse(fs.readFileSync(path.join(dir, `${BASE}.json`), "utf8")); } catch { return null; }
  const kind = meta.kind === "pasted" ? "txt" : meta.kind;
  if (!kind || !(KINDS as readonly string[]).includes(kind)) return null;
  const file = path.join(dir, `${BASE}.${kind}`), text = path.join(dir, `${BASE}.txt`);
  if (!fs.existsSync(file)) return null;
  const shown = (f: string) => (f.startsWith(ROOT + path.sep) ? path.relative(ROOT, f) : f);
  return { kind: meta.kind as OldResume["kind"], file: shown(file), text_file: fs.existsSync(text) ? shown(text) : null, bytes: fs.statSync(file).size, at: meta.at ?? "" };
}

/** Throws nothing: every old copy goes first, so a PDF never sits beside the text of the Word file before it. */
function clear(dir: string) {
  for (const k of [...KINDS, "json"]) fs.rmSync(path.join(dir, `${BASE}.${k}`), { force: true });
}

export type SaveResult = { ok: true; resume: OldResume; read: boolean } | { ok: false; code: "too_big" | "bad_kind" | "empty" };

/** Keep an uploaded file (bytes) or pasted text. `read`: a text copy was made, so any AI tool can read it. */
export async function saveOldResume(input: { name: string; bytes: Buffer } | { text: string }): Promise<SaveResult> {
  const dir = uploadDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const at = new Date().toISOString();
  if ("text" in input) {
    const text = tidy(input.text);
    if (!text) return { ok: false, code: "empty" };
    clear(dir);
    fs.writeFileSync(path.join(dir, `${BASE}.txt`), text + "\n", { mode: 0o600 });
    fs.writeFileSync(path.join(dir, `${BASE}.json`), JSON.stringify({ kind: "pasted", at }), { mode: 0o600 });
    return { ok: true, resume: oldResume()!, read: true };
  }
  if (input.bytes.length > MAX_BYTES) return { ok: false, code: "too_big" };
  if (!input.bytes.length) return { ok: false, code: "empty" };
  const kind = kindOf(input.name, input.bytes.subarray(0, 4));
  if (!kind) return { ok: false, code: "bad_kind" };
  clear(dir);
  const file = path.join(dir, `${BASE}.${kind}`);
  fs.writeFileSync(file, input.bytes, { mode: 0o600 });
  let text: string | null = null;
  if (kind === "docx") text = docxText(input.bytes);
  else if (kind === "pdf") text = await pdfText(file);
  if (text && kind !== "txt") fs.writeFileSync(path.join(dir, `${BASE}.txt`), text + "\n", { mode: 0o600 });
  fs.writeFileSync(path.join(dir, `${BASE}.json`), JSON.stringify({ kind, at }), { mode: 0o600 });
  return { ok: true, resume: oldResume()!, read: kind === "txt" || kind === "md" || !!text };
}

/** "Use another one" / "remove it": the file and its text copy go. */
export function removeOldResume() {
  clear(uploadDir());
}
