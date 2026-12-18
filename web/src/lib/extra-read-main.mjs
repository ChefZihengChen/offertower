// The extra-jobs reader as its own process: `node extra-read-main.mjs`. Started by lib/extra.ts with process.execPath, so a
// big read never holds up the web server. Settings come from the environment; the answer is one line on stdout.
import { readExtra, writeOff } from "./extra-read.mjs";

const dir = process.env.OJ_EXTRA_DIR;
const outDir = process.env.OJ_EXTRA_OUT_DIR || undefined;
const sourcesFile = process.env.OJ_EXTRA_SOURCES;
// Only the real host, or (for the tests) a server on this computer: nothing else can be named.
const base = /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(process.env.OJ_EXTRA_BASE ?? "") ? process.env.OJ_EXTRA_BASE : undefined;
const timeoutMs = Number(process.env.OJ_EXTRA_TIMEOUT_MS) > 0 ? Number(process.env.OJ_EXTRA_TIMEOUT_MS) : undefined;
const now = Number(process.env.OJ_EXTRA_NOW) > 0 ? Number(process.env.OJ_EXTRA_NOW) : undefined;

// progress for the web app: one line now and then (not more than twice a second, but the end of each part always)
let lastNote = 0, lastPart = "";
function note(n) {
  const t = Date.now();
  if (n.part === lastPart && n.done < n.total && t - lastNote < 400) return;
  lastNote = t; lastPart = n.part;
  process.stdout.write(`\nOJ_EXTRA_PROGRESS ${JSON.stringify(n)}\n`);
}

let r;
if (!dir || !sourcesFile) r = { status: "failed", code: "no_dir", message: "OJ_EXTRA_DIR and OJ_EXTRA_SOURCES are needed" };
else if (process.argv[2] === "off") { writeOff(dir); r = { status: "off" }; }
else r = await readExtra({ dir, outDir, sourcesFile, base, timeoutMs, now, onProgress: note, libraryFile: process.env.OJ_EXTRA_LIBRARY || undefined,
  log: process.env.OJ_EXTRA_DEBUG ? (s) => console.error(`[extra ${Math.round(process.resourceUsage().maxRSS / 1024)} MB] ${s}`) : undefined });
r.maxRssMb = Math.round(process.resourceUsage().maxRSS / 1024);
process.stdout.write(`\nOJ_EXTRA_RESULT ${JSON.stringify(r)}\n`);
process.exit(0);
