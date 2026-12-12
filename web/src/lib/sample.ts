import "server-only";
import path from "node:path";
import { importSampleIfEmpty as run } from "./sample-core.mjs";

/** The fictional sample jobs in shared/sample go into an empty jobs table (first start). */
export async function importSampleIfEmpty(db: { query: (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>; exec: (sql: string) => Promise<void> }) {
  const dir = path.resolve(process.cwd(), "..", "shared", "sample");
  try {
    const n = await run(db, dir);
    if (n) console.log(`[open-jobhunt] imported ${n} fictional sample jobs`);
    return n;
  } catch (e) {
    // a missing or broken sample file must not stop the app: it starts with an empty job table
    console.error("[open-jobhunt] could not import the sample jobs", e);
    return 0;
  }
}
