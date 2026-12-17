// Background AI processes the app started: what happens to them when the app closes.
//
//   Ctrl+C, kill (SIGINT / SIGTERM / SIGHUP) or a normal exit: the app kills them itself (`killOnClose`).
//   kill -9, a crash, the power going: nothing can run, so they live on. Each one is written to a small file
//   (`ai-procs.json` in the data folder) when it starts; the next start reads it and ends the ones still alive
//   (`sweep`). A process is ended only when its number AND its start time (to the second) are the ones written
//   down, so a stranger that got the same number later is left alone.
//
// No database and no `@/` imports: a plain Node test can run it.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const PROCS_FILE = "ai-procs.json";

type Entry = { pid: number; group: boolean; start: string; cmd: string; owner: number; ownerStart: string };
type Info = { pgid: number; start: string; cmd: string };

/** The start time (to the second), group and command line of a process, from `ps`; null when it is not there (or no `ps`). */
export function psInfo(pid: number | undefined): Info | null {
  if (process.platform === "win32" || !Number.isSafeInteger(pid) || (pid as number) <= 1) return null;
  try {
    const out = execFileSync("ps", ["-o", "pgid=,lstart=,command=", "-p", String(pid)], { encoding: "utf8", timeout: 3000, env: { ...process.env, LC_ALL: "C" }, stdio: ["ignore", "pipe", "ignore"] }).trim();
    const m = /^(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+([\s\S]*)$/.exec(out);
    return m ? { pgid: Number(m[1]), start: m[2].replace(/\s+/g, " "), cmd: m[3].slice(0, 200) } : null;
  } catch { return null; }
}

function readList(file: string): Entry[] {
  try {
    const v = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(v) ? v.filter((e) => e && Number.isSafeInteger(e.pid) && typeof e.start === "string" && typeof e.cmd === "string") : [];
  } catch { return []; }
}
function writeList(file: string, list: Entry[]) {
  try {
    if (!list.length) { fs.rmSync(file, { force: true }); return; }
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch { /* not writing it only costs the clean-up after a crash */ }
}

export function procRegistry(dir: string) {
  const file = path.join(dir, PROCS_FILE);
  const me = (): { owner: number; ownerStart: string } => ({ owner: process.pid, ownerStart: psInfo(process.pid)?.start ?? "" });
  return {
    file,
    /** Write a started process down. Needs its number; false when `ps` cannot tell about it (then it is not covered after a crash). */
    add(pid: number | undefined, group: boolean): boolean {
      const i = psInfo(pid);
      if (!i || !pid) return false;
      writeList(file, [...readList(file).filter((e) => e.pid !== pid), { pid, group, start: i.start, cmd: i.cmd, ...me() }]);
      return true;
    },
    remove(pid: number | undefined) {
      if (!pid) return;
      const list = readList(file);
      if (list.some((e) => e.pid === pid)) writeList(file, list.filter((e) => e.pid !== pid));
    },
    /** Remove every entry this process wrote. */
    removeMine() {
      const list = readList(file);
      if (list.some((e) => e.owner === process.pid)) writeList(file, list.filter((e) => e.owner !== process.pid));
    },
    /** At start: end what an app that is gone left behind. Entries of an app that still runs are left alone. */
    sweep(): { killed: number; dropped: number } {
      const list = readList(file);
      let killed = 0, dropped = 0;
      const keep: Entry[] = [];
      for (const e of list) {
        if (e.owner === process.pid) { keep.push(e); continue; }
        const o = e.owner > 1 ? psInfo(e.owner) : null;
        if (o && e.ownerStart && o.start === e.ownerStart) { keep.push(e); continue; }   // its app is still there
        const i = psInfo(e.pid);
        if (i && i.start === e.start) {   // the command line is not compared: it can still be the app's own for a moment after the start
          try { if (e.group && i.pgid === e.pid) process.kill(-e.pid, "SIGKILL"); else process.kill(e.pid, "SIGKILL"); killed++; } catch { /* gone just now */ }
        } else dropped++;
      }
      if (keep.length !== list.length) writeList(file, keep);
      return { killed, dropped };
    },
  };
}

/** Run `killAll` when the process is asked to end (Ctrl+C, kill, closed terminal) or exits. After that the signal goes on
 *  as it would have: when nobody else listens for it (Next's own handler does), the process ends with it. */
export function killOnClose(killAll: () => void): void {
  process.once("exit", killAll);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    const h = () => {
      try { killAll(); } catch { /* ending anyway */ }
      process.off(sig, h);
      if (process.listenerCount(sig) === 0) process.kill(process.pid, sig);
    };
    process.on(sig, h);
  }
}
