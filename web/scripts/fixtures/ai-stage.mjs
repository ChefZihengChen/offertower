// For the tests that let the app start an AI: a folder with two stand-ins for the user's tools (fake-ai.mjs), the script
// they follow and the calls they got. No real AI is ever started.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const temp = (name) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), name)); process.on("exit", () => fs.rmSync(d, { recursive: true, force: true })); return d; };

/** script(s): what they do from now on (fake-ai.mjs lists it). go(): the ones that "hold" answer. away(), back(): they are not
 *  on this computer, and are again. */
export function stage() {
  const dir = temp("oj-fake-ai-");
  const at = (f) => path.join(dir, f);
  for (const tool of ["claude", "codex"]) fs.writeFileSync(at(tool), `#!/bin/sh\nexec "${process.execPath}" "${path.join(import.meta.dirname, "fake-ai.mjs")}" "${dir}" ${tool} "$@"\n`, { mode: 0o755 });
  let round = 0;
  const script = (s) => { for (const f of ["go", "late-done"]) fs.rmSync(at(f), { force: true }); fs.writeFileSync(at("scenario.json"), JSON.stringify({ round: ++round, ...s })); };
  // whole lines only: a stand-in still writing its line (a long one is not written at once) has not ended it with "\n" yet
  const calls = (role) => (fs.existsSync(at("calls.jsonl")) ? fs.readFileSync(at("calls.jsonl"), "utf8").split("\n").slice(0, -1).filter(Boolean).map((l) => JSON.parse(l)) : [])
    .filter((c) => c.round === round && (!role || c.role === role));
  const move = (from, to) => { for (const f of ["claude", "codex"]) fs.renameSync(at(f + from), at(f + to)); };
  script({});
  return { dir, at, script, calls, go: () => fs.writeFileSync(at("go"), ""), tool: (id) => ({ id, name: id, path: at(id) }), away: () => move("", "-away"), back: () => move("-away", "") };
}
