import "server-only";
import path from "node:path";
import { exec, q } from "./db";
import { replaceSampleFeeds } from "./feed";
import { forgetCompanies } from "./match";
import { noteManualImport, writeState } from "./refresh-state";
import { manualImported } from "./extra";
import { importJobs, resolveImport, type ImportResult } from "./jobs-import-core.mjs";

// `node oj.mjs jobs import [file]` (lib/jobs-import-core.mjs has the rules). The path is relative to the repository
// root; the app reads the file itself, so tens of megabytes never pass through a request.
const ROOT = path.resolve(process.cwd(), "..");
const g = globalThis as unknown as { __jobsImport?: boolean };

const MESSAGES: Record<string, string> = {
  bad_path: "Give a path relative to the project folder, such as pipeline/out/jobs.v1.jsonl.gz.",
  no_file: "No such file. Run python3 pipeline/run.py first, then import again.",
  outside_repo: "Only files inside the project folder can be imported.",
  bad_name: "Only a jobs file in format v1 (jobs….v1.jsonl.gz) can be imported.",
  busy: "An import is already running. Wait for it to finish.",
};

export async function jobsImport(body: Record<string, unknown>, onProgress?: (n: { part: string; done: number | null; total: number | null }) => void, internal = false): Promise<{ status: number; body: Record<string, unknown> }> {
  const files = resolveImport(ROOT, body.file ?? "pipeline/out/jobs.v1.jsonl.gz");
  if (files.error !== undefined) return { status: files.error === "no_file" ? 404 : 422, body: { ok: false, code: files.error, message: MESSAGES[files.error] } };
  if (g.__jobsImport) return { status: 409, body: { ok: false, code: "busy", message: MESSAGES.busy } };
  g.__jobsImport = true;
  try {
    const db = { query: (s: string, p?: unknown[]) => q(s, p), exec };
    const r: ImportResult = await importJobs(db, files, { sampleDir: path.join(ROOT, "shared", "sample"), onProgress });
    // (one the app started writes its own state, refresh-core.mjs refreshOnce: jobs put in before the boards were read are not a refresh)
    if (!internal) await noteManualImport(r);
    // real jobs are in: today's undecided sample cards give way to real ones (cards the user acted on stay)
    const sw = await replaceSampleFeeds();
    if (sw.removed > 0 && sw.added > 0) await writeState({ swapped: sw.added, swappedAt: Date.now() }).catch(() => {});
    // an import the refresh did not start (node oj.mjs jobs import): data that waited for the library may be in it now
    if (!internal) await manualImported(r).catch((e) => console.error("[open-jobhunt] could not note the extra jobs", e));
    return { status: 200, body: { ok: true, ...r, file: path.relative(ROOT, files.jobs), see: "/library" } };
  } catch (e) {
    console.error("[open-jobhunt] job import failed", e);
    return { status: 422, body: { ok: false, code: "bad_file", message: e instanceof Error ? e.message : "The file could not be read." } };
  } finally {
    g.__jobsImport = false;
    forgetCompanies();   // what the import brought can be searched by company name at once
  }
}
