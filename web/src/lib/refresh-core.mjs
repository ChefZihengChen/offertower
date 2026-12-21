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

/** Should a refresh start now? lastSuccessAt is in ms, or null when there never was one.
 *  `onboarded` means "may fetch": the profile is complete, or the user already agreed to fetch right away (onboarding.fetch_jobs = "now"). */
export function shouldRefresh({ now, onboarded, lastSuccessAt, running, env = {}, status = null, lastStartedAt = null, firstCheck = false, force = false }) {
  if (env.OJ_AUTO_REFRESH === "0") return { go: false, why: "switched_off" };
  if (running) return { go: false, why: "running" };
  if (!onboarded) return { go: false, why: "no_profile" };
  // force: the extra jobs were just switched on, or their retry is due: the 20 hours do not count
  if (!force && lastSuccessAt != null && now - lastSuccessAt <= REFRESH_AFTER_MS) return { go: false, why: "fresh" };
  // No Python: do not start a program every hour. Try again after 24 hours, or on the first look after a restart.
  if (status === "no_python" && !firstCheck && lastStartedAt != null && now - lastStartedAt < NO_PYTHON_RETRY_MS) return { go: false, why: "no_python_wait" };
  return { go: true, why: force ? "extra_due" : lastSuccessAt == null ? "never" : "stale" };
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
export async function runPipeline({ spawn, platform, cwd, env, args = [], timeoutMs = PIPELINE_TIMEOUT_MS, onProgress = null }) {
  // with onProgress the pipeline is asked (OJ_PROGRESS=1) to print one line per step: @@oj-progress {"part":"boards|filter|merge|write","done":N,"total":M}
  if (onProgress) env = { ...env, OJ_PROGRESS: "1" };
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
        child = spawn(py, ["pipeline/run.py", ...args], { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      } catch (e) {
        return missing(e);
      }
      let pending = "";
      const take = (d) => { out = (out + d).slice(-8000); };
      // whole lines: the progress notes go to onProgress and are not part of the text kept for an error message
      const takeOut = (d) => {
        if (!onProgress) return take(d);
        const text = pending + d;
        const cut = text.lastIndexOf("\n");
        pending = cut < 0 ? text.slice(-4000) : text.slice(cut + 1);
        if (cut < 0) return;
        const keep = [];
        for (const line of text.slice(0, cut + 1).split("\n")) {
          const m = /^@@oj-progress (\{.*\})\s*$/.exec(line);
          if (m) { try { onProgress(JSON.parse(m[1])); } catch { /* not a note */ } } else keep.push(line);
        }
        take(keep.join("\n"));
      };
      child.stdout?.on("data", takeOut);
      child.stderr?.on("data", take);
      child.on("error", missing);
      child.on("close", (code) => { take(pending); end({ code, text: out }); });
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

// ---------------------------------------------------------------- the optional extra jobs (lib/extra.ts, lib/extra-read.mjs)

export const EXTRA_READ_TIMEOUT_MS = 16 * 60_000;   // the reader stops itself after 15 minutes; this is the hard stop behind it
export const EXTRA_MAX_WAIT_MS = 20 * 3600_000;

/** How long to wait before the next try after `fails` reads in a row went wrong: the next hourly look, then 1, 2, 4, 8, 16 and at most 20 hours. */
export const extraBackoffMs = (fails) => (fails <= 1 ? 0 : Math.min(EXTRA_MAX_WAIT_MS, 3600_000 * 2 ** (Math.min(fails, 8) - 2)));

/**
 * Run the reader (lib/extra-read-main.mjs) as its own Node process. Resolves with the reader's answer, or
 * { status: "failed" | "offline", code } when it could not be started, crashed, was stopped or said nothing; never rejects.
 * onChild(child) lets the caller stop it (switching the extra jobs off while it downloads).
 */
export function runExtraReader({ spawn, execPath, script, nodeArgs = [], cwd, env, timeoutMs = EXTRA_READ_TIMEOUT_MS, onChild = () => {}, onProgress = null }) {
  return new Promise((resolve) => {
    let out = "", done = false, timer = null, killed = false;
    const end = (v) => { if (!done) { done = true; if (timer) clearTimeout(timer); onChild(null); resolve(v); } };
    let child;
    try {
      child = spawn(execPath, [...nodeArgs, script], { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      return end({ status: "failed", code: "no_start", message: String(e?.message ?? e) });
    }
    // pid and once: so that the guard's stop (lib/guard) can end this process too, not only the buttons of this page
    onChild({ pid: child.pid, once: (e, f) => child.once(e, f), kill: () => { killed = true; try { child.kill(); } catch { /* already gone */ } return true; } });
    let partial = "";
    child.stdout?.on("data", (d) => {
      // progress lines go to onProgress and are not kept; the rest (the answer) is
      const text = partial + d;
      const cut = text.lastIndexOf("\n");
      partial = cut < 0 ? text.slice(-20_000) : text.slice(cut + 1);
      const whole = cut < 0 ? "" : text.slice(0, cut + 1);
      const keep = [];
      for (const line of whole.split("\n")) {
        const m = /^OJ_EXTRA_PROGRESS (\{.*\})\s*$/.exec(line);
        if (m) { if (onProgress) { try { onProgress(JSON.parse(m[1])); } catch { /* not a note */ } } } else keep.push(line);
      }
      out = (out + keep.join("\n")).slice(-60_000);
    });
    child.stderr?.on("data", () => {});
    child.on("error", (e) => end({ status: "failed", code: "no_start", message: String(e?.message ?? e) }));
    child.on("close", (code) => {
      out += partial;
      const m = /OJ_EXTRA_RESULT (\{.*\})\s*$/m.exec(out);
      if (m) { try { return end(JSON.parse(m[1])); } catch { /* fall through */ } }
      end({ status: "failed", code: killed ? "stopped" : code == null ? "killed" : `exit_${code}`, message: tailOf(out) });
    });
    timer = setTimeout(() => { killed = true; try { child.kill(); } catch { /* gone */ } end({ status: "failed", code: "timeout" }); }, timeoutMs);
    timer.unref?.();
  });
}

/**
 * What the reader's answer changes in the saved state. res is the answer of runExtraReader, st the saved state.
 * ok: data in use; stale / failed / offline: a problem and the next try later (not for a changed format: trying again
 * does not help until the app is updated, so it waits for the next 20 hours); a dead end never touches what is in the library.
 */
export function extraOutcome(res, st, now, inToday = false) {
  const at = (v) => { const n = typeof v === "string" ? Date.parse(v) : NaN; return isNaN(n) ? null : n; };
  const patch = {};
  const src = at(res?.sourceAt);
  // (the date of the data in use is set when the import has put the jobs into the library: extra.ts, never here)
  // stale data with no date of its own must not keep the date of an earlier read
  if (src != null || res?.status === "stale") patch.extraSourceAt = src;
  if (res?.status === "ok" && Array.isArray(res.failed) && res.failed.length) {
    // some of the files could not be read: the rest is used (and what was not read is kept as it was), but this is not a
    // full success: say so and look again at the next hourly check, then with the usual waits
    const fails = (st.extraFails ?? 0) + 1;
    return { ...patch, extraProblem: "partial", extraFails: fails, extraDueAt: now + extraBackoffMs(fails) };
  }
  if (res?.status === "ok") {
    // extraFails is not cleared here: it is cleared when the import has worked (extra.ts), so a refresh that keeps failing after a good read waits longer each time
    Object.assign(patch, { extraProblem: null, extraDueAt: null });
    return patch;
  }
  if (res?.format) return { ...patch, extraProblem: "format", extraDueAt: null, extraFails: (st.extraFails ?? 0) + 1 };
  const fails = (st.extraFails ?? 0) + 1;
  // inToday: this day's run has already put jobs into the library and only some companies are missing. A later try that cannot
  // reach the source does not take that back: it is still "some are in", the rest is tried again.
  const problem = res?.status === "stale" ? "stale" : inToday && st.extraProblem === "partial" ? "partial" : "failed";
  return { ...patch, extraProblem: problem, extraFails: fails, extraDueAt: now + extraBackoffMs(fails) };
}

/**
 * The read worked but the rest of the refresh did not (busy, the pipeline failed, the import broke): when to look again.
 * Null when something is planned already (a partial failure's wait stays as it was), else the next hourly look, then
 * 1, 2, 4 ... at most 20 hours, the same waits as a failed read.
 */
export function extraRetryPatch(st, now) {
  if (st.extraChoice === "off" || st.extraDueAt != null) return null;
  const fails = (st.extraFails ?? 0) + 1;
  return { extraFails: fails, extraDueAt: now + extraBackoffMs(fails) };
}

/**
 * One refresh, start to end: the pipeline, then the import. deps: { now(), spawn, platform, cwd, env, state: { set(patch) },
 * importJobs(): Promise<{imported, closed}>, onProgress(note) }. State fields: lastStartedAt, lastSuccessAt (ms), status,
 * imported, closed, errorCode, errorTail.
 * Optional deps.extra: { imported(importResult), retry() }. The big-company data is NOT downloaded here: the pipeline reads
 * whatever files an earlier download left (pipeline/.work/extra) and the jobs from there stay as they are. imported is called
 * after every import that worked; retry when the pipeline was busy or failed, or the import broke (a download that waits to
 * be put into the library then tries again at a later look).
 * deps.args: the switches of run.py (BUILD_ONLY: from what is on this computer already). deps.boardsRead false: the job boards
 * were not (all) read for this build, so it does not count as today's refresh (lastSuccessAt stays, the boards are still due).
 * deps.before: jobs an earlier build of the same refresh put in already; they are counted with this one's.
 */
export async function refreshOnce(deps) {
  const { state, extra } = deps;
  await state.set({ lastStartedAt: deps.now() });
  const retry = async () => { if (extra?.retry) await extra.retry().catch((e) => console.error("[open-jobhunt] could not plan the retry", e)); };
  const r = await runPipeline(deps);
  if (r.kind === "busy") { await retry(); return { ok: false, status: "busy", code: "busy" }; } // someone else is refreshing: no error, try next check
  if (r.kind !== "ok") {
    await retry();
    await state.set({ status: r.kind, errorCode: r.code, errorTail: r.tail });
    return { ok: false, status: r.kind, code: r.code };
  }
  try {
    const n = await deps.importJobs();
    const imported = (n.imported ?? 0) + (deps.before?.imported ?? 0), closed = n.closed ?? 0;
    await state.set({ ...(deps.boardsRead === false ? {} : { lastSuccessAt: deps.now() }), status: "ok", imported, closed, errorCode: null, errorTail: null });
    if (extra?.imported) await extra.imported(n).catch((e) => console.error("[open-jobhunt] could not note the extra jobs", e));
    return { ok: true, status: "ok", imported, closed };
  } catch (e) {
    const code = e && typeof e === "object" && typeof e.code === "string" ? `import_${e.code}` : "import_failed";
    await retry();
    await state.set({ status: "failed", errorCode: code, errorTail: tailOf(e instanceof Error ? e.message : String(e)) });
    return { ok: false, status: "failed", code };
  }
}

/** The two halves of run.py: read the job boards into the cache (minutes, the internet), and build the files from the cache (no internet). */
export const READ_ONLY = ["--read-only"];
export const BUILD_ONLY = ["--build-only"];
/** Only slow boards are left for this long: what is read already goes into the library, and the reading goes on. */
export const EARLY_BUILD_MS = 20_000;

/**
 * The refresh of the job boards: read them all, then build and import. Building does not need the reading to be over, so when only
 * slow boards are left, what is there goes in first and once more at the end. deps: { now, state, read(onNote) -> the answer of
 * runPipeline(READ_ONLY), build({ boardsRead, before }) -> the answer of refreshOnce(BUILD_ONLY), onBoards(what the page shows, or
 * null when it is over), earlyMs }. A read that failed builds nothing more; what an early build put in stays.
 */
export async function refreshBoards({ now, state, read, build, onBoards = () => {}, earlyMs = EARLY_BUILD_MS }) {
  await state.set({ lastStartedAt: now() });
  let boards = { done: null, total: null, waiting: 0, names: [], early: false, reading: true };
  const show = (patch) => { boards = { ...boards, ...patch }; onBoards(boards); };
  show({});
  let timer = null, early = null, over = false;
  const buildEarly = () => {
    if (over) return;
    early = Promise.resolve(build({ boardsRead: false })).then((r) => { if (r.ok) show({ early: true }); return r; }, (e) => { console.error("[open-jobhunt] early import failed", e); return null; });
  };
  try {
    const r = await read((n) => {
      if (n.part === "boards") show({ done: n.done, total: n.total, ...(n.total != null && n.done >= n.total ? { waiting: 0, names: [] } : {}) });
      else if (n.part === "waiting") {
        show({ done: n.done, total: n.total, waiting: Math.max(0, (n.total ?? 0) - (n.done ?? 0)), names: Array.isArray(n.names) ? n.names.filter((x) => typeof x === "string").slice(0, 3) : [] });
        if (!timer) timer = setTimeout(buildEarly, earlyMs);
      }
    });
    over = true;
    if (timer) clearTimeout(timer);
    show({ reading: false, waiting: 0, names: [] });
    const first = early ? await early : null;
    if (r.kind === "busy") return { ok: false, status: "busy", code: "busy" };
    if (r.kind !== "ok") {
      await state.set({ status: r.kind, errorCode: r.code, errorTail: r.tail });
      return { ok: false, status: r.kind, code: r.code };
    }
    return await build({ boardsRead: true, before: first?.ok ? { imported: first.imported } : undefined });
  } finally {
    over = true;
    if (timer) clearTimeout(timer);
    onBoards(null);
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
  return { age: s.lastSuccessAt == null ? null : ageOf(s.lastSuccessAt, now), running: !!s.running, problem, refused: problem === "failed" && s.code === "boards_refused", boards: s.running ? s.boards ?? null : null };
}

/** How the reading of the job boards is going, and what it waits for ("" when there is nothing real to say). b: RefreshBoards. */
export function boardsText(b, t) {
  if (!b || b.done == null || !b.total) return "";
  const N = (n) => n.toLocaleString("en-US");
  if (!b.reading) return t("招聘页读完了，正在整理", "The career pages are read; sorting the jobs");
  if (b.waiting > 0) {
    const who = b.names.length ? t(`（${b.names.join("、")}${b.waiting > b.names.length ? " 等" : ""}）`, ` (${b.names.join(", ")}${b.waiting > b.names.length ? " and others" : ""})`) : "";
    return t(`还在等 ${N(b.waiting)} 家回得慢的招聘页${who}，等不到就先跳过，下次再读`, `waiting for ${N(b.waiting)} slow career page${b.waiting === 1 ? "" : "s"}${who}; any that do not answer are skipped and read next time`)
      + (b.early ? t("。其他公司的岗位已经放进来了", ". Jobs from the other companies are already in") : "");
  }
  return t(`已读 ${N(b.done)} / ${N(b.total)} 家公司的招聘页`, `${N(b.done)} of ${N(b.total)} career pages read`);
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
    const how = boardsText(note.boards, t);
    return how ? t(`正在后台准备岗位：${how}`, `Getting jobs ready in the background: ${how}`) : t("正在后台准备岗位…", "Getting jobs ready in the background…");
  }
  const how = note.running ? boardsText(note.boards, t) : "";
  if (how) parts.push(t(`正在后台更新：${how}`, `updating in the background: ${how}`));
  else if (note.running) parts.push(t("正在后台更新…", "updating in the background…"));
  else if (note.problem === "no_python") parts.push(t("没找到 Python，岗位没法自动更新。装好 Python 3 后重启网页，或者跟你的 AI 说“刷新岗位”", "Python was not found, so jobs cannot update by themselves. Install Python 3 and restart the web app, or tell your AI \"refresh jobs\""));
  else if (note.problem === "offline") parts.push(t("上次自动更新没连上网，会再试", "The last automatic update could not reach the internet; it will try again"));
  else if (note.problem === "failed" && note.refused) parts.push(t("招聘页拒绝了自动读取，稍后会自动再试", "The job boards refused the automatic read; it will try again later"));
  else if (note.problem === "failed") parts.push(t("上次自动更新没成功，会再试", "The last automatic update did not work; it will try again"));
  return parts.join(" · ");
}

/** The purple "these are samples" banner. s: { auto (the app refreshes by itself), status, onboarded }. With automatic
 *  refresh on it says real jobs are coming by themselves (first time about 15 minutes); it only sends the user to
 *  their AI when automatic refresh is off or the last try failed. t is the app's t("中文", "English"). */
export function sampleBannerText(s, t) {
  const head = t("这些是虚构的样例岗位，用来熟悉操作，不能真的投。", "These are made-up sample jobs to practise with; you cannot apply to them. ");
  const ai = t("让你的 AI「刷新岗位」换成真实岗位。", "Ask your AI to \"refresh jobs\" for real ones.");
  if (!s.auto) return head + ai;
  if (s.status === "no_python") return head + t("没找到 Python，没法自动准备真实岗位。装好 Python 3 后重启网页，或者", "Python was not found, so real jobs cannot be prepared automatically. Install Python 3 and restart the web app, or ") + ai.replace(/^Ask/, "ask");
  if (s.status === "offline") return head + t("上次自动准备没连上网，会再试；你也可以", "The last automatic try could not reach the internet and it will try again; you can also ") + ai.replace(/^Ask/, "ask");
  if (s.status === "failed" && s.code === "boards_refused") return head + t("招聘页拒绝了自动读取，稍后会自动再试；你也可以", "The job boards refused the automatic read and it will try again later; you can also ") + ai.replace(/^Ask/, "ask");
  if (s.status === "failed") return head + t("上次自动准备没成功，会再试；你也可以", "The last automatic try did not work and it will try again; you can also ") + ai.replace(/^Ask/, "ask");
  if (!s.onboarded) return head + t("建好档案后，会自动在后台准备真实岗位，第一次大约需要 15 分钟，好了会自动出现。", "Once your profile is set up, real jobs are prepared in the background by themselves. The first time takes about 15 minutes, and they show up on their own.");
  return head + t("正在后台自动准备真实岗位，第一次大约需要 15 分钟，好了会自动出现，不用做别的。", "Real jobs are being prepared in the background. The first time takes about 15 minutes, and they show up on their own; there is nothing else to do.");
}

/** How many real jobs replaced the sample cards in the last half hour (0: nothing to say). */
export function swappedCount(s, now) {
  return s.swappedAt != null && now - s.swappedAt < SWAP_NOTE_MS && (s.swapped ?? 0) > 0 ? s.swapped : 0;
}

export const swappedText = (n, t) => t(`真实岗位已准备好：岗位库里的样例岗位已换成 ${n} 个真实岗位`, `Real jobs are ready: the sample jobs in the job library were replaced by ${n} real job${n === 1 ? "" : "s"}`);

// ---------------------------------------------------------------- the line about the extra jobs (design 大公司岗位_自动补设计 3.2)

/** How long the "big-company jobs are in" line stays green. */
export const EXTRA_DONE_NOTE_MS = 30 * 60_000;

/**
 * What the status line says about the extra jobs, or null when it has nothing to add (the caller then shows the line it
 * always showed; while jobs are being added that is the progress bar, components/FillParts.tsx). s: { note (refreshNote),
 * swapped (a number above 0: the green "real jobs are ready" line has the floor), extra (the \`extra\` of refreshView), now }. t is the app's t("中文", "English"); date turns "YYYY-MM-DD" into the short date.
 * Returns { id, tone: "blue" | "green" | "gray", text, append, search, action }: append = the text goes after the usual
 * "jobs updated ..." with " · "; search = the line ends with a link to the search page; action = the button after it
 * ("retry": try now, "continue": go on after "not today"). Ids R1..R9 are the design's; S9..S11 the older ones for old or unreadable data.
 * Order: being added now; samples just swapped; a problem with the whole library (same cause, not repeated here); stopped for
 * today; just done; an update running now; a problem with the extra jobs only.
 */
/** The one sentence for "not today" (the job library, after a reload, and Settings say the same). */
export const stoppedToday = (t) => t("今天先不更新大公司岗位，明天打开网页时再更新。已经在岗位库里的不动。", "Not updating big-company jobs today; it starts again when you open the app tomorrow. Jobs already in your library stay.");

/** The one sentence for "stop all AI" while the big-company update was running or would run. */
export const aiStoppedText = (t) => t("更新停下了：你停下了所有 AI。恢复以后会接着更新。", "Update paused: you stopped all AI. It picks up again once you resume.");

/** "Stop all AI" while the last part (putting into the library) is under way: it is finished, then it stops. */
export const aiStoppedClosingText = (t) => t("已停下所有 AI。手上的这一步收尾完就停，很快就好。", "You stopped all AI. The step under way will finish, and that is all; it takes a moment.");

export function extraLine(s, t, date = (d) => d) {
  const x = s.extra;
  if (!x || x.choice !== "on") return null;
  // "stop all AI" is on: the update is paused, whatever an earlier run said about itself ("updated") is not true of this moment
  if (x.ai_stopped && x.phase != null) {
    // still under way: only what has begun to be put into the library goes on to its end (quick); sorting and downloading are ended
    const closing = x.progress?.step === "import" || x.progress?.part === "write";
    return { id: closing ? "R10w" : "R10", tone: "gray", text: closing ? aiStoppedClosingText(t) : aiStoppedText(t), append: false, search: false, action: null };
  }
  // nothing runs, and today's update did not end well: it is paused (what an earlier run said about itself is not true of today)
  if (x.ai_stopped && x.cut_short) return { id: "R10", tone: "gray", text: aiStoppedText(t), append: false, search: false, action: null };
  if (x.phase != null && !x.skipped_today) return null;
  if ((s.swapped ?? 0) > 0) return null;
  if (s.note?.problem) return null;
  const line = (id, tone, text, more = {}) => ({ id, tone, text, append: false, search: false, action: null, ...more });
  const sd = x.source_date ? date(x.source_date) : "";
  if (x.skipped_today && x.phase != null) {
    // sorting and putting into the library are not cut off half way (the same run also updates the other jobs): it ends on its own
    // about how long: putting into the library is quick, sorting takes a few minutes (no numbers: it depends on the computer)
    const quick = x.progress?.step === "import";
    return line("R3w", "blue", quick
      ? t("今天先不更新了。正在把手上的收尾，很快就好。请先别关运行网页的那个窗口，收尾完就停。", "Not updating any more today. Wrapping up what is under way, which will be done very soon. Please leave the window that runs the web app open. It stops by itself when that is done.")
      : t("今天先不更新了。正在把手上的收尾，大约还要几分钟。请先别关运行网页的那个窗口，收尾完就停。", "Not updating any more today. Wrapping up what is under way, which takes a few more minutes. Please leave the window that runs the web app open. It stops by itself when that is done."), { action: "continue" });
  }
  // "stop all AI" was let go, but the update of today has not begun again: nothing is said (not "updated": it is not)
  if (x.cut_short && !x.ai_stopped && !x.skipped_today) return null;
  const recent = (ms) => ms != null && s.now - ms < EXTRA_DONE_NOTE_MS;
  // "not today" came when everything was in already (nothing waits, no company missing): it is shown as done, not as stopped
  const whole = !x.problem && !x.pending && x.ever_ok && (recent(x.ok_at) || recent(x.first_done_at));
  if (x.skipped_today && !whole) {
    // part of the jobs went in before the stop: said as it is
    const n = x.added ?? 0;   // (what went in today, whether or not something still waits: a company missing is not "waiting")
    const N = n.toLocaleString("en-US");
    if (n > 0) return line("R3", "gray", t(`今天先不更新了。已经放进岗位库 ${N} 个，现在能搜到${x.pending ? "，其余的等你点「继续更新」" : ""}。`, `Not updating any more today. ${N} job${n === 1 ? " is" : "s are"} in your library and can be searched now${x.pending ? "; the rest waits until you press Continue updating" : ""}.`), { action: "continue", search: true });
    return line("R3", "gray", stoppedToday(t), { action: "continue" });
  }
  if (whole) {
    // the first time's number only while nothing was done after it; a later one that brought nothing says so (added is 0)
    const last = x.last_added !== undefined ? x.last_added : x.added;   // (the program's own count of that import, kept past midnight)
    const n = (last !== 0 && recent(x.first_done_at) && (x.ok_at == null || x.first_done_at >= x.ok_at) ? x.first_added : last) ?? 0;
    const N = n.toLocaleString("en-US");
    if (n > 0) return line("R1", "green", t(`岗位库更新好了，新增 ${N} 个岗位。现在就能在岗位库里搜到，对口的会排在前面。`, `Your job library is updated: ${N} job${n === 1 ? "" : "s"} added. Search them now; the ones that fit you rank near the top.`), { search: true });
    return line("R2", "gray", t("岗位库更新好了，这次没有新增。", "Your job library is up to date; none added this time."));
  }
  if (s.note?.running) return null;
  if (x.problem === "stale") return x.ever_ok
    ? line("S9", "gray", sd ? t(`大公司岗位的数据停在 ${sd}，来源那边还没更新`, `big-company data stopped at ${sd}; the source has not updated since`)
      : t("大公司岗位的数据太旧了，来源那边还没更新", "big-company data is too old; the source has not updated since"), { append: true })
    : line("S10", "blue", sd ? t(`大公司岗位的数据停在 ${sd}，太旧了，先不放进来。来源更新后会自动放进来。`, `Big-company data stopped at ${sd}. That is too old to add; we'll add it once the source updates.`)
      : t("大公司岗位的数据太旧了，先不放进来。来源更新后会自动放进来。", "Big-company data is too old to add. We'll add it once the source updates."));
  if (x.problem === "format") return line("S11", "gray", t("大公司岗位的来源改了格式，这一版读不了，已有的岗位还在。请更新 Open JobHunt", "the big-company source changed its format and this version can't read it. Jobs you have stay. Please update Open JobHunt"), { append: true });
  const spent = (x.retries_today ?? 0) >= 2;   // no more tries by itself today (lib/extra-fill.ts MAX_AUTO_RETRIES)
  if (x.problem === "failed") return spent
    ? line("R7", "gray", t("大公司岗位今天没更新成，明天再试。", "Big-company jobs could not be added today. We'll try again tomorrow."), { action: "retry" })
    : line("R6", "blue", t("大公司岗位这次没下载成，过一会儿会再试。其他岗位不受影响。", "Big-company jobs did not download. We'll try again in a while. Other jobs are not affected."), { action: "retry" });
  // data that waits for the library only says "could not be added" when a try failed (a retry is planned); one the user stopped is no failure
  if (x.pending && x.retry_due) {
    // some of it went in earlier today: those can be searched now, and the line says so
    const n = x.added ?? 0, N = n.toLocaleString("en-US");
    const some = n > 0 ? t(`先放进去的 ${N} 个现在就能搜到。`, ` The ${N} added earlier can be searched now.`) : "";
    return line("R8", spent ? "gray" : "blue", spent ? t("大公司岗位下载好了，但没能放进岗位库。明天再试，不用重新下载。", "Big-company jobs are downloaded but could not be added. We'll try again tomorrow without downloading again.") + some
      : t("大公司岗位下载好了，但没能放进岗位库，会再试，不用重新下载。", "Big-company jobs are downloaded but could not be added. We'll try again without downloading again.") + some, { action: "retry", search: n > 0 });
  }
  if (x.problem === "partial" && x.ever_ok) return line("R9", spent ? "gray" : "blue", spent ? t("大公司岗位先更新了一部分，现在就能搜到。有些公司今天没下载到，剩下的明天再试。", "Some big-company jobs are in, and you can search them now. Some companies did not download today; we'll try the rest again tomorrow.")
    : t("大公司岗位先更新了一部分，现在就能搜到。有些公司这次没下载到，剩下的会再试。", "Some big-company jobs are in, and you can search them now. Some companies did not download this time; we'll try the rest again."), { action: "retry", search: true });
  return null;
}
