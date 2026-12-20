// Every word of the big-company fill (docs/specs/大公司岗位_自动补设计.md section 3) except the result lines, which are extraLine in
// lib/refresh-core.mjs, and what the three-part bar shows. Imports nothing but types, so a plain Node test can load it.
import type { T } from "@/lib/i18n";
import type { ExtraProgress, ExtraView } from "@/lib/refresh-core.mjs";
import { stoppedToday } from "../lib/refresh-core.mjs";

const num = (n: number) => Math.round(n).toLocaleString("en-US");
const jobs = (n: number) => `${num(n)} big-company job${n === 1 ? "" : "s"}`;

/** The size in words. The first time was measured (2026-12-15), about 185 MB. A later one depends on what changed: the one number
 *  there is (last_mb) is what the last whole daily update really downloaded; without it a range is given, not a promise. */
export const sizeText = (t: T, first: boolean, lastMb: number | null = null) => first ? t("约 200 MB", "About 200 MB")
  : lastMb != null && lastMb > 0 ? t(`上次更新下载了约 ${num(lastMb)} MB，这次看更新了多少`, `The last update downloaded about ${num(lastMb)} MB; this one depends on what changed`)
  : t("通常约 100–200 MB，看更新了多少", "Usually about 100–200 MB, depending on what changed");

/** A run that goes on after part of the jobs went in today: the page says it fills in the rest, not that it starts over. The program
 *  decides when the run starts (`rest`) and keeps it for the whole run, though the problem it began with is cleared when the download is done. */
export const isRest = (x: Pick<ExtraView, "rest" | "added">) => x.rest === true && (x.added ?? 0) > 0;

/** After "not today" the general "stopped" sentence is said only when nothing went in today; otherwise the line with the number (R3) is. */
export const generalStopNote = (x: { skipped_today: boolean; phase: unknown; added: number | null }) => x.skipped_today && x.phase == null && (x.added ?? 0) === 0;

/**
 * The time of the last good fill the page may say "done" with: the program's own `ok_at` while it is recent; for a run this page saw
 * end with nothing to put in, the moment it saw it end. Never the latter after "not today" (another page may have stopped the run,
 * and then nothing was done just now): the old number would be told as new.
 */
export function okAtShown(x: { ok_at: number | null; skipped_today: boolean }, now: number, ended: number | null, windowMs: number): number | null {
  if (x.ok_at != null && now - x.ok_at < windowMs) return x.ok_at;
  return x.skipped_today ? x.ok_at : ended ?? x.ok_at;
}

/** The rest words follow the program while a run goes on (a count of an earlier run is never carried into the next); only the last
 *  moment, when the program already says it ended but the page still draws the run, keeps what was shown (`ended`). */
export const holdRest = (prev: number, x: Pick<ExtraView, "rest" | "added">, ended: boolean): number => (ended ? prev : isRest(x) ? x.added ?? 0 : 0);

export const fillText = {
  title: (t: T) => t("正在更新岗位库", "Updating your job library"),
  titleRest: (t: T) => t("正在更新岗位库", "Updating your job library"),
  rest: (t: T, n: number) => t(`先放进去的 ${num(n)} 个已经能搜到了，这次只更新剩下的公司。`, `The ${num(n)} added first can be searched already; this time only the rest is updated.`),
  ended: (t: T) => t("大公司岗位", "Big-company jobs"),
  what: (t: T) => t("这次加什么", "What gets added"),
  whatBody: (t: T, names: string[]) => (names.length ? t(`${names.join("、")} 等。`, `${names.join(", ")} and others. `) : "")
    + t("我们自己读不到这些公司的招聘页。", "We can't read their career pages ourselves."),
  source: (t: T) => t("数据来自", "Source"),
  sourceBody: (t: T) => t("Stapply，别人整理的公开岗位数据，可能比官网慢。", "Stapply, a public job dataset put together by someone else. It can lag behind company sites."),
  size: (t: T) => t("这次下载", "Download"),
  sizePending: (t: T) => t("不用再下载，上次的已经下载好了", "Nothing more to download; it is already here from last time"),
  // the question before anything is downloaded (DEC-020): what, why, how big, how long; nothing starts until "Download" is pressed
  askTitle: (t: T) => t("要下载大公司岗位吗？", "Download big-company jobs?"),
  askWhy: (t: T) => t("补上我们自己读不到的大公司岗位。", "This adds big-company jobs we can't read ourselves."),
  askTime: (t: T) => t("大约 5–10 分钟，看网速", "About 5–10 minutes, depending on your connection"),
  askTimeLabel: (t: T) => t("大约多久", "How long"),
  askDownload: (t: T) => t("下载", "Download"),
  askSkip: (t: T) => t("今天先不", "Not today"),
  askEscape: (t: T) => t("没点「下载」之前，什么都不会下载。按 Esc 或点外面，等于「今天先不」。", "Nothing is downloaded until you press Download. Pressing Esc or clicking outside means Not today."),
  small: (t: T) => t("网页照常用，先别关运行它的窗口。你的档案和简历不会发出去。", "Keep using the app, and leave the window that runs it open. Your profile and resume are not sent."),
  quiet: (t: T) => t("以后自动更新，不用每天弹", "Update automatically from now on, without this pop-up"),
  background: (t: T) => t("后台继续，我先用网页", "Continue in the background"),
  skip: (t: T) => t("今天先不更新", "Not updating today"),
  off: (t: T) => t("以后不要大公司岗位", "No more big-company jobs"),
  escape: (t: T) => t("按 Esc 或点外面，也是后台继续。", "Pressing Esc or clicking outside also continues in the background."),
  ok: (t: T) => t("知道了", "OK"),
  retry: (t: T) => t("现在再试", "Try now"),
  resume: (t: T) => t("继续更新", "Continue updating"),
  undo: (t: T) => t("撤销", "Undo"),
  search: (t: T) => t("去岗位库看 →", "See the library →"),
  from: (t: T, first: boolean, lastMb: number | null = null) => t("来自 Stapply · ", "From Stapply · ") + sizeText(t, first, lastMb),
  steps: (t: T) => [t("下载", "Download"), t("整理", "Sort"), t("放进岗位库", "Add to library")],
  done: (t: T) => t("（完成）", " (done)"),
  allDone: (t: T) => t("全部完成", "All done"),
  pickingUp: (t: T) => t("正在接着更新…", "Picking up the update…"),
  // what the buttons and the first look answer
  skipped: (t: T) => stoppedToday(t),
  turnedOff: (t: T, removed: number) => removed > 0
    ? t(`以后不要大公司岗位了，移除了 ${num(removed)} 个岗位。想要的时候，去「设置」打开。`, `Big-company jobs are off. ${num(removed)} job${removed === 1 ? "" : "s"} removed. You can turn them back on in Settings.`)
    : t("以后不要大公司岗位了。想要的时候，去「设置」打开。", "Big-company jobs are off. You can turn them back on in Settings."),
  offline: (t: T) => t("没连上大公司岗位的来源。", "Could not reach the source of the big-company jobs."),
  notStarted: (t: T) => t("没能开始，过一会儿再试。", "It could not start. Try again in a moment."),
  noPython: (t: T) => t("没找到 Python，现在下载了也用不上。装好 Python 3 后重启网页。", "Python was not found, so the data can't be used yet. Install Python 3 and restart the web app."),
  lost: (t: T) => t("和程序断开了。看看运行网页的那个窗口是不是关了。", "Lost contact with the program. Check that the window that runs the web app is still open."),
  // "turn this off?"
  offTitle: (t: T) => t("以后不要大公司岗位了？", "No more big-company jobs?"),
  offRemove: (t: T, n: number) => t(`岗位库里的 ${num(n)} 个大公司岗位会移除。`, `${jobs(n)} will be removed from your library.`),
  offKeep: (t: T, n: number) => t(`你收藏过、定制过材料、已投或标了不合适的 ${num(n)} 个会留下，做好的简历也在。`, `The ${num(n)} you saved, had materials made for, applied to or marked Not a fit stay${n === 1 ? "s" : ""}, with the resumes already made.`),
  offStop: (t: T) => t("正在更新的也会停下。", "What is being updated now stops too."),
  offAgain: (t: T) => t("数字刚才变了，请再确认一次。", "The numbers just changed. Please confirm again."),
  offYes: (t: T) => t("关掉并移除", "Turn off and remove"),
  offNo: (t: T) => t("先不关", "Keep it on"),
  removing: (t: T) => t("正在移除…", "Removing…"),
};

// ------------------------------------------------------------------------------------------------ the three-part bar

const STEP = { download: 0, sort: 1, import: 2 } as const;
/** Nothing moved for this long: say so. */
export const SLOW_MS = 60_000;

/** How far along, 0 to 3: whole numbers are finished steps. In "sort", reading the pages is the first half and filtering the
 *  second (a way to draw it, not a share of the time). Only from real counts; a part without numbers does not move it. */
export function position(p: ExtraProgress): number {
  const f = p.done != null && p.total ? Math.min(1, p.done / p.total) : 0;
  // Each step is 0..0.99 from counts the program really has, and only the step that follows makes it 100%:
  //  download: reading the lists is the first tenth (sources looked at, and how much of the one being read: row groups), then the
  //            job texts downloaded / all to download; sort: other companies' pages done / all (first half), then jobs filtered / all (second
  //            half; merging and saving have no count and hold their place); add to the library: bytes of the file written / all.
  const look = p.total ? Math.min(1, ((p.done ?? 0) + Math.min(1, p.frac ?? 0)) / p.total) : 0;
  const part = { look: 0.1 * look, jobs: 0.1 + 0.89 * f, wait: 0, boards: 0.5 * f, merge: 0.5, filter: 0.5 + 0.49 * f, write: 0.99, bytes: 0.99 * f, index: 0.99 }[p.part];
  return STEP[p.step] + Math.min(0.99, part);
}

/** The three percents shown under the bars. `finished`: the program said the run ended well, and the page shows all three at 100 for a moment. */
export const stepPercents = (step: number, at: number, finished: boolean): number[] =>
  [0, 1, 2].map((i) => (finished ? 100 : percentOf(i, i < step ? i + 1 : i === step ? at : 0)));

/** The run ended well: not stopped by the user ("not today", or "stop all AI"), not turned off, nothing missing and nothing waiting. Only then is "100, 100, 100" shown. */
export const endedWhole = (x: Pick<ExtraView, "choice" | "skipped_today" | "problem" | "pending"> & Partial<Pick<ExtraView, "ai_stopped">>): boolean =>
  x.choice === "on" && !x.ai_stopped && !x.skipped_today && x.problem == null && !x.pending;

/** The whole percent shown for step `i` (0 download, 1 sort, 2 add to the library) when the bar is at `at`: finished steps 100, the one
 *  under way at most 99, the ones to come 0. */
export const percentOf = (i: number, at: number): number => (at >= i + 1 ? 100 : at <= i ? 0 : Math.min(99, Math.floor((at - i) * 100 + 1e-6)));

/** What is drawn: `at` never goes back while one fill runs, though the program may wait for another update and start sorting again. */
export type Held = { at: number; p: ExtraProgress };
export function advance(held: Held | null, p: ExtraProgress | null): Held | null {
  if (!p) return null;
  const at = position(p);
  // an earlier step than the one shown is another run (one fill never leaves a step it has finished): it starts over
  if (!held || STEP[p.step] < STEP[held.p.step]) return { at, p };
  if (p.part === "wait") return { at: Math.max(held.at, at), p };
  // numbers behind what was already shown: keep the words that go with the bar
  if (at < held.at && held.p.part !== "wait") return { at: held.at, p: { ...held.p, movedAt: p.movedAt } };
  return { at: Math.max(held.at, at), p };
}

/** True when this part has no count to draw (the bar shows moving stripes). */
export const uncounted = (p: ExtraProgress) => p.total == null || p.done == null || p.part === "look";

export function stepText(t: T, p: ExtraProgress, pct: number = percentOf(STEP[p.step], position(p))): string {
  const mb = p.bytes >= 1e6 ? t(`，已下载 ${num(p.bytes / 1e6)} MB`, `, ${num(p.bytes / 1e6)} MB so far`) : "";
  const known = p.done != null && !!p.total;
  const of = known ? t(` ${num(p.done!)} / ${num(p.total!)}`, `, ${num(p.done!)} of ${num(p.total!)}`) : "";
  if (p.step === "download") {
    const head = t("第 1 步，共 3 步：下载。", "Step 1 of 3: Download. ");
    return head + (p.part === "jobs" && known ? t(`岗位 ${num(p.done!)} / ${num(p.total!)}`, `${num(p.done!)} of ${num(p.total!)} jobs`) : t("正在看有哪些岗位", "Checking which jobs there are")) + mb;
  }
  if (p.step === "sort") {
    const head = t("第 2 步，共 3 步：整理。", "Step 2 of 3: Sort. ");
    if (p.part === "wait") return head + t("等另一次更新做完就开始", "Starts when another update finishes");
    if (p.part === "filter") return head + t("筛选岗位", "Filtering jobs") + of;
    if (p.part === "merge") return head + t("正在合并重复的岗位", "Merging duplicates");
    if (p.part === "write") return head + t("正在保存结果", "Saving the result");
    return head + t("顺便更新其他公司的招聘页", "Also updating other companies' job pages") + of;
  }
  if (p.part === "index") return t("第 3 步，共 3 步：放进岗位库。马上好", "Step 3 of 3: Add to your library. Almost done");
  return t("第 3 步，共 3 步：放进岗位库", "Step 3 of 3: Add to your library") + (known ? t(` ${pct}%`, `, ${pct}%`) : "");   // (the same number as under the bar: one source, one rounding)
}

/** Said when nothing moved for a minute; waiting for another update says so already. */
export function slowText(t: T, p: ExtraProgress, now: number): string {
  if (p.part === "wait" || now - p.movedAt < SLOW_MS) return "";
  const left = p.part === "boards" && p.done != null && p.total ? p.total - p.done : 0;
  return left > 0 && left <= 200 ? t(`还剩 ${num(left)} 家回得慢，还在等`, `${num(left)} slow page${left === 1 ? "" : "s"} left, still waiting`)
    : t("这一步比平时慢，还在进行", "This step is slower than usual and still running");
}
