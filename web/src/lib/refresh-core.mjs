// Background refresh of the job library, the parts that decide and describe (no database, no server): when to refresh,
// which Python to start, what the pipeline's exit means, and how the "jobs updated ..." line reads. lib/refresh.ts
// wires them to the real process and database; scripts/refresh.test.mjs runs them with a fake process.

export const REFRESH_AFTER_MS = 20 * 3600_000;
export const CHECK_EVERY_MS = 3600_000;
export const PIPELINE_TIMEOUT_MS = 90 * 60_000;
export const NO_PYTHON_RETRY_MS = 24 * 3600_000;
export const SWAP_NOTE_MS = 30 * 60_000;
const REFUSED = /every board refused the automatic read|拒绝了自动读取/i;
const TAIL_LINES = 8;
const TAIL_CHARS = 1200;

/** Should a refresh start now? lastSuccessAt is in ms, or null when there never was one. */
export function shouldRefresh({ now, onboarded, lastSuccessAt, running, env = {}, status = null, lastStartedAt = null, firstCheck = false }) {
  if (env.OJ_AUTO_REFRESH === "0") return { go: false, why: "switched_off" };
  if (running) return { go: false, why: "running" };
  if (!onboarded) return { go: false, why: "no_profile" };
  if (lastSuccessAt != null && now - lastSuccessAt <= REFRESH_AFTER_MS) return { go: false, why: "fresh" };
  // No Python: do not start a program every hour. Try again after 24 hours, or on the first look after a restart.
  if (status === "no_python" && !firstCheck && lastStartedAt != null && now - lastStartedAt < NO_PYTHON_RETRY_MS) return { go: false, why: "no_python_wait" };
  return { go: true, why: lastSuccessAt == null ? "never" : "stale" };
}

/** The Python programs to try, in order. */
export const pythonCandidates = (platform) => (platform === "win32" ? ["py", "python"] : ["python3"]);

/** On a Mac without the Command Line Tools, /usr/bin/python3 is only a shell that asks to install them. */
export const isPythonShell = (text) => /xcode-select|command line developer tools|command line tools/i.test(String(text ?? ""));

/** Keep only the end of the output: a few lines, never the whole of it. */
export function tailOf(text) {
  const lines = String(text ?? "").split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);
  return lines.slice(-TAIL_LINES).join("\n").slice(-TAIL_CHARS);
}

/** Start the pipeline with the first Python that exists. spawn is child_process.spawn (or a fake of it).
 *  Resolves { kind: "ok" | "offline" | "busy" | "no_python" | "failed", code?, tail } and never rejects. */
export async function runPipeline({ spawn, platform, cwd, env, timeoutMs = PIPELINE_TIMEOUT_MS }) {
  let tail = "";
  for (const py of pythonCandidates(platform)) {
    const r = await new Promise((resolve) => {
      let out = "";
      let done = false;
      let timer = null;
      const end = (v) => { if (!done) { done = true; if (timer) clearTimeout(timer); resolve(v); } };
      const missing = (e) => end({ missing: e?.code === "ENOENT" || e?.code === "EACCES", text: String(e?.message ?? e) });
      let child;
      try {
        child = spawn(py, ["pipeline/run.py"], { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      } catch (e) {
        return missing(e);
      }
      const take = (d) => { out = (out + d).slice(-8000); };
      child.stdout?.on("data", take);
      child.stderr?.on("data", take);
      child.on("error", missing);
      child.on("close", (code) => end({ code, text: out }));
      timer = setTimeout(() => { try { child.kill(); } catch { /* already gone */ } end({ code: null, timedOut: true, text: out }); }, timeoutMs);
      timer.unref?.();
    });
    tail = tailOf(r.text);
    if (r.missing) continue;
    if (r.timedOut) return { kind: "failed", code: "timeout", tail };
    if (r.code === 0) return { kind: "ok", tail };
    if (isPythonShell(r.text)) return { kind: "no_python", code: "no_python", tail };
    // pipeline exit codes: 1 = no job board could be read (offline), 2 = bad arguments or no boards to read,
    // 3 = another refresh is already running (not a failure)
    // exit 1 with this text is not "no internet": every board answered, and every one refused the automatic read
    if (r.code === 1 && REFUSED.test(r.text)) return { kind: "failed", code: "boards_refused", tail };
    if (r.code === 1) return { kind: "offline", code: "offline", tail };
    if (r.code === 3) return { kind: "busy", code: "busy", tail };
    return { kind: "failed", code: r.code == null ? "killed" : `exit_${r.code}`, tail };
  }
  return { kind: "no_python", code: "no_python", tail };
}

/**
 * One refresh, start to end. deps: { now(), spawn, platform, cwd, env, state: { set(patch) },
 * importJobs(): Promise<{imported, closed}> }. State fields: lastStartedAt, lastSuccessAt (ms), status, imported,
 * closed, errorCode, errorTail.
 */
export async function refreshOnce(deps) {
  const { state } = deps;
  await state.set({ lastStartedAt: deps.now() });
  const r = await runPipeline(deps);
  if (r.kind === "busy") return { ok: false, status: "busy", code: "busy" }; // someone else is refreshing: no error, try next check
  if (r.kind !== "ok") {
    await state.set({ status: r.kind, errorCode: r.code, errorTail: r.tail });
    return { ok: false, status: r.kind, code: r.code };
  }
  try {
    const n = await deps.importJobs();
    await state.set({ lastSuccessAt: deps.now(), status: "ok", imported: n.imported ?? 0, closed: n.closed ?? 0, errorCode: null, errorTail: null });
    return { ok: true, status: "ok", imported: n.imported ?? 0, closed: n.closed ?? 0 };
  } catch (e) {
    const code = e && typeof e === "object" && typeof e.code === "string" ? `import_${e.code}` : "import_failed";
    await state.set({ status: "failed", errorCode: code, errorTail: tailOf(e instanceof Error ? e.message : String(e)) });
    return { ok: false, status: "failed", code };
  }
}

/** How old, in the unit the line shows: just now (under 1 hour), hours (up to 47), days (48 hours and more). */
export function ageOf(updatedAt, now) {
  const h = Math.floor(Math.max(0, now - updatedAt) / 3600_000);
  if (h < 1) return { unit: "now", n: 0 };
  if (h < 48) return { unit: "hours", n: h };
  return { unit: "days", n: Math.floor(h / 24) };
}

/** What the page should say, before wording. s: { running, lastSuccessAt: ms | null, status: string | null }. */
export function refreshNote(s, now) {
  const problem = s.status === "no_python" || s.status === "offline" || s.status === "failed" ? s.status : null;
  if (s.lastSuccessAt == null && !s.running && !problem) return null;
  return { age: s.lastSuccessAt == null ? null : ageOf(s.lastSuccessAt, now), running: !!s.running, problem, refused: problem === "failed" && s.code === "boards_refused" };
}

/** The line, in the interface language. t is the app's t("中文", "English"). */
export function refreshText(note, t) {
  if (!note) return "";
  const parts = [];
  if (note.age) {
    const { unit, n } = note.age;
    parts.push(
      unit === "now" ? t("岗位库更新于刚刚", "Jobs updated just now")
        : unit === "hours" ? t(`岗位库更新于 ${n} 小时前`, `Jobs updated ${n} hour${n === 1 ? "" : "s"} ago`)
          : t(`岗位库更新于 ${n} 天前`, `Jobs updated ${n} days ago`),
    );
  } else if (note.running) {
    return t("正在后台准备岗位…", "Getting jobs ready in the background…");
  }
  if (note.running) parts.push(t("正在后台更新…", "updating in the background…"));
  else if (note.problem === "no_python") parts.push(t("没找到 Python，岗位没法自动更新。装好 Python 3 后重启网页，或者跟你的 AI 说“刷新岗位”", "Python was not found, so jobs cannot update by themselves. Install Python 3 and restart the web app, or tell your AI \"refresh jobs\""));
  else if (note.problem === "offline") parts.push(t("上次自动更新没连上网，会再试", "The last automatic update could not reach the internet; it will try again"));
  else if (note.problem === "failed" && note.refused) parts.push(t("招聘页拒绝了自动读取，稍后会自动再试", "The job boards refused the automatic read; it will try again later"));
  else if (note.problem === "failed") parts.push(t("上次自动更新没成功，会再试", "The last automatic update did not work; it will try again"));
  return parts.join(" · ");
}

/** The purple "these are samples" banner. s: { auto (the app refreshes by itself), status, onboarded }. With automatic
 *  refresh on it says real jobs are coming by themselves (first time about 15-20 minutes); it only sends the user to
 *  their AI when automatic refresh is off or the last try failed. t is the app's t("中文", "English"). */
export function sampleBannerText(s, t) {
  const head = t("这些是虚构的样例岗位，用来熟悉操作，不能真的投。", "These are made-up sample jobs to practise with; you cannot apply to them. ");
  const ai = t("让你的 AI「刷新岗位」换成真实岗位。", "Ask your AI to \"refresh jobs\" for real ones.");
  if (!s.auto) return head + ai;
  if (s.status === "no_python") return head + t("没找到 Python，没法自动准备真实岗位。装好 Python 3 后重启网页，或者", "Python was not found, so real jobs cannot be prepared automatically. Install Python 3 and restart the web app, or ") + ai.replace(/^Ask/, "ask");
  if (s.status === "offline") return head + t("上次自动准备没连上网，会再试；你也可以", "The last automatic try could not reach the internet and it will try again; you can also ") + ai.replace(/^Ask/, "ask");
  if (s.status === "failed" && s.code === "boards_refused") return head + t("招聘页拒绝了自动读取，稍后会自动再试；你也可以", "The job boards refused the automatic read and it will try again later; you can also ") + ai.replace(/^Ask/, "ask");
  if (s.status === "failed") return head + t("上次自动准备没成功，会再试；你也可以", "The last automatic try did not work and it will try again; you can also ") + ai.replace(/^Ask/, "ask");
  if (!s.onboarded) return head + t("建好档案后，会自动在后台准备真实岗位，第一次大约需要 15–20 分钟，好了会自动出现。", "Once your profile is set up, real jobs are prepared in the background by themselves. The first time takes about 15-20 minutes, and they show up on their own.");
  return head + t("正在后台自动准备真实岗位，第一次大约需要 15–20 分钟，好了会自动出现，不用做别的。", "Real jobs are being prepared in the background. The first time takes about 15-20 minutes, and they show up on their own; there is nothing else to do.");
}

/** How many real jobs replaced the sample cards in the last half hour (0: nothing to say). */
export function swappedCount(s, now) {
  return s.swappedAt != null && now - s.swappedAt < SWAP_NOTE_MS && (s.swapped ?? 0) > 0 ? s.swapped : 0;
}

export const swappedText = (n, t) => t(`真实岗位已准备好：岗位库里的样例岗位已换成 ${n} 个真实岗位`, `Real jobs are ready: the sample jobs in the job library were replaced by ${n} real job${n === 1 ? "" : "s"}`);
