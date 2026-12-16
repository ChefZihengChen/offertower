// Load lib/match.ts (and lib/vocab.ts) in plain Node, for tests and for scripts/match-compare.mjs. The file is written
// for Next.js: it imports "server-only", "./db" and other files without their extension, and a JSON file. The hooks
// below give Node what Next gives it; "./db" is replaced by the query function the caller passes in, so the real
// matching code runs against whatever database the caller opened (an embedded Postgres in the tests).
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const LIB = path.join(import.meta.dirname, "..", "src", "lib");
const DB_STUB = "data:text/javascript," + encodeURIComponent(
  "export const q = (sql, params = []) => globalThis.__matchQuery(sql, params);" +
  "export const one = async (sql, params = []) => (await q(sql, params))[0] ?? null;" +
  "export const json = (v) => JSON.stringify(v);" +
  "export const exec = (sql) => (globalThis.__matchExec ? globalThis.__matchExec(sql) : q(sql));");
let hooked = false;

function hook() {
  if (hooked) return;
  hooked = true;
  registerHooks({
    resolve(spec, ctx, next) {
      if (spec === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
      const from = ctx.parentURL?.startsWith("file:") ? fileURLToPath(ctx.parentURL) : "";
      if (from.startsWith(LIB) && spec.startsWith(".")) {
        if (spec === "./db") return { url: DB_STUB, shortCircuit: true };
        const file = path.resolve(path.dirname(from), spec);
        if (!path.extname(file) && fs.existsSync(`${file}.ts`)) return { url: pathToFileURL(`${file}.ts`).href, shortCircuit: true };
        if (file.endsWith(".json")) return { url: pathToFileURL(file).href, importAttributes: { type: "json" }, shortCircuit: true };
      }
      return next(spec, ctx);
    },
    load(url, ctx, next) {
      // a JSON file imported without "with { type: 'json' }" (the bundler does not need it)
      if (url.startsWith("file:") && url.endsWith(".json")) {
        return { format: "module", source: `export default ${fs.readFileSync(fileURLToPath(url), "utf8")};`, shortCircuit: true };
      }
      return next(url, ctx);
    },
  });
}

/** The matching modules, with every query going to `query(sql, params) -> rows`. */
export async function loadMatch(query) {
  hook();
  globalThis.__matchQuery = query;
  const [M, V, L] = await Promise.all([import("../src/lib/match.ts"), import("../src/lib/vocab.ts"), import("../src/lib/labels.ts")]);
  return { M, V, L };
}
