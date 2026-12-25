import Link from "next/link";
import { box, empty, field, link, page, btn } from "@/components/ui";
import {
  changedText, clientName, durationText, errorReport, errorText, failedText, isRun, lookedText, missingText, nextWay, notRecorded, notReported, nothingFound, outcomeMark, outcomeText, reachedText, rowsText, startedTag, startedText, stepClock, stepName, stepResult, sumText, toolText, versionText, type RunItem,
} from "@/components/log-text";
import { CLIENTS, foldLooks, outcomeOf, OUTCOMES, sumOf, type Sum } from "@/lib/guard/log-read";
import { jobsNamed } from "@/lib/log-search";
import { CopyError, CopyRun, ExportLog } from "./LogTools";
import {
  actionText, billingText, clearsText, clock, failKind, goneJob, isLeakBlock, listJobName, logChipsShown, logEmpty, logIntro, metaText, reasonDetail, rowResult, tokensText, undoStateText, verifyText, blockedKindText, type LogItem, type T, type VerifyAnswer,
} from "@/components/guard-text";
import { ensureProfile, requireUser } from "@/lib/auth";
import { cardView, jobOf } from "@/lib/cards";
import { getFacts, getProfile, LOCAL_ZONE, safeZone } from "@/lib/feed";
import { guard } from "@/lib/guard";
import { getT } from "@/lib/locale";
import { titled } from "@/lib/page-title";
import { UndoButton, UndoToday } from "./UndoActions";
import { RestartBackup } from "./RestartBackup";

export const generateMetadata = () => titled("AI 记录", "AI activity");

// "AI 记录" (docs/specs/AI底线_设计.md section 2): every AI action, one line each, newest first, grouped by day in the
// user's time zone; filters in the address; "Take back" on each line that can be, "Take back all of today" with a list
// first; the check of the record on top. The log holds codes only, never content: the job's name is looked up here.

// "Writing" (background) and "Email sync" are each shown only once it goes through the guard (guard-flags.ts): before, nothing could be under it
const SHOWN = logChipsShown();
const CHIPS = ([
  { id: "", who: undefined },
  { id: "writing", who: "background_ai" },
  { id: "mail", who: "mail" },
  { id: "forms", who: "extension" },
  { id: "chat", who: "chat_ai" },
  { id: "stops", who: undefined },
] as const).filter((c) => (c.id !== "writing" || SHOWN.writing) && (c.id !== "mail" || SHOWN.mail));
const DAYS = [1, 7, 30, 3650] as const;

const chipText = (t: T, id: string) => ({ "": t("全部", "All"), writing: t("写材料", "Writing"), mail: t("同步邮件", "Email sync"), forms: t("填表", "Forms"), chat: t("对话里的 AI", "AI in chat"), stops: t("停下和拦下", "Stopped & blocked") }[id] ?? id);
const dayText = (t: T, d: number) => (d === 1 ? t("今天", "Today") : d === 7 ? t("最近 7 天", "Last 7 days") : d === 30 ? t("最近 30 天", "Last 30 days") : t("全部", "All time"));
// the same rows whose line says 停下 / 恢复, 拦下了, 没让它做 or 被停下拦住 (not 出错没做成: that is not a stop)
const isStopLike = (i: LogItem) => i.action === "stop" || i.action === "resume" || i.result === "blocked" || failKind(i) === "refused" || failKind(i) === "stopped";

function dayKey(iso: string, tz: string) {
  try { return new Date(iso).toLocaleDateString("en-CA", { timeZone: tz }); } catch { return iso.slice(0, 10); }
}
function dayLabel(t: T, locale: "zh" | "en", key: string, today: string, yesterday: string) {
  if (key === today) return t("今天", "Today");
  if (key === yesterday) return t("昨天", "Yesterday");
  // the key is already the user's own day: read it as noon UTC and print it in UTC, so no time zone moves it
  return new Date(`${key}T12:00:00Z`).toLocaleDateString(locale === "en" ? "en-US" : "zh-CN", { month: "long", day: "numeric", weekday: "short", timeZone: "UTC" });
}

/** The steps of a run: when, what, how it ended, how long, how many tokens. One under the other in a narrow window. */
function Steps({ t, i, locale }: { t: T; i: RunItem; locale: "zh" | "en" }) {
  return (
    <ol className="mt-2 divide-y divide-slate-200 rounded-md border border-slate-200" data-log-steps>
      {i.steps.map((s) => (
        <li key={s.seq} data-step={s.step} className="flex flex-col gap-x-4 px-3 py-2 text-slate-700 sm:flex-row">
          {/* the row is written when the step ends: it began that many ms before */}
          <span className="shrink-0 text-slate-600 tabular-nums sm:w-24">{stepClock(locale, s, LOCAL_ZONE)}</span>
          <span className="min-w-0 flex-1 break-words text-slate-900">{stepName(t, s)}</span>
          <span className="shrink-0">{[stepResult(t, s), durationText(t, s.ms), tokensText(t, s.tokens) || (s.model ? notReported(t) : "")].filter(Boolean).join(" · ")}</span>
        </li>
      ))}
    </ol>
  );
}

function Details({ t, i, when, logged }: { t: T; i: RunItem; when: string; logged?: string }) {
  // a piece that is missing is said to be missing, never 0; only for the runs that use the user's plan
  const spends = i.who === "background_ai" || (i.who === "mail" && ["done", "failed"].includes(outcomeOf(i)) && i.why !== "no_jobs" && i.why !== "paused");
  const missing = isRun(i) && spends ? missingText(t, i) : "";
  // a run that did not finish: how far it got, the error and the code version; every run: the version
  const broke = isRun(i) && ["failed", "stopped"].includes(outcomeOf(i));
  const error = broke ? errorText(t, i) : null;
  return (
    <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 rounded-md bg-slate-50 p-3 text-slate-700 sm:grid-cols-[auto_minmax(0,1fr)]">
      {/* a line written down afterwards: the time it really ran first, then when it went into the record */}
      <dt className="text-slate-600">{logged ? t("运行时间", "Ran at") : t("时间", "Time")}</dt><dd>{when}</dd>
      {logged && <><dt className="text-slate-600">{t("记下时间", "Recorded at")}</dt><dd data-log-recorded>{logged}{t("（跑完后补记的）", " (written down after it ran)")}</dd></>}
      {durationText(t, i.ms) && <><dt className="text-slate-600">{t("用时", "Took")}</dt><dd data-log-took>{durationText(t, i.ms)}</dd></>}
      {/* who started it (your press, your words in the chat, the background check…); a line that doesn't say is said not to */}
      {(startedText(t, i.trigger) || missing) && <><dt className="text-slate-600">{t("谁发起的", "Started by")}</dt><dd data-log-trigger={i.trigger}>{startedText(t, i.trigger) || (i.recorded ? t("没记", "Not recorded") : notRecorded(t))}</dd></>}
      <dt className="text-slate-600">{t("结果", "Result")}</dt><dd>{rowResult(t, i)}</dd>
      {reasonDetail(t, i) && <><dt className="text-slate-600">{t("原因", "Why")}</dt><dd>{reasonDetail(t, i)}</dd></>}
      {error && <>
        {reachedText(t, i) && <><dt className="text-slate-600">{t("做到哪一步", "Got as far as")}</dt><dd data-log-reached>{reachedText(t, i)}</dd></>}
        <dt className="text-slate-600">{t("具体报错", "Error message")}</dt>
        <dd className="min-w-0" data-log-error>
          {error.code && <pre tabIndex={0} aria-label={t("具体报错", "Error message")} className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded border border-slate-200 bg-white p-2 text-xs">{error.code}</pre>}
          {error.note && <p className={error.code ? "mt-1 text-slate-600" : ""}>{error.note}</p>}
        </dd>
      </>}
      {isRun(i) && <><dt className="text-slate-600">{t("代码版本", "Code version")}</dt><dd data-log-version>{versionText(t, i)}</dd></>}
      {error && <><dt className="sr-only">{t("复制", "Copy")}</dt><dd className="sm:col-start-2"><CopyError text={errorReport(t, i)} /></dd></>}
      {i.tool && <><dt className="text-slate-600">{t("用的工具", "Tool")}</dt><dd className="break-words">{toolText(t, i)}</dd></>}
      {(i.model || missing) && <><dt className="text-slate-600">{t("模型", "Model")}</dt><dd className="break-words" data-log-model>{i.model ?? missing}</dd></>}
      {i.domain && <><dt className="text-slate-600">{t("连到哪里", "Connected to")}</dt><dd className="break-words">{i.domain}</dd></>}
      {(i.tokens !== null || missing) && <><dt className="text-slate-600">{t("用量", "Usage")}</dt><dd data-log-usage>{tokensText(t, i.tokens) || missing}{billingText(t, i.billing) ? ` · ${billingText(t, i.billing)}` : ""}</dd></>}
      {i.result === "blocked" && isLeakBlock(i) && <>
        <dt className="text-slate-600">{t("为什么拦", "Why")}</dt>
        <dd>{t(`要发出去的内容里有你的${blockedKindText(t, i.blockedKind ?? "")}。个人信息只用来申请岗位，不发到别处。`, `What was going out contained your ${blockedKindText(t, i.blockedKind ?? "")}. Your personal information is used only to apply for jobs.`)}</dd>
        <dt className="text-slate-600">{t("怎么认出来的", "How")}</dt>
        <dd>{t("在这台电脑上和你的档案逐字比对，比对结果不离开这台电脑。", "It was compared word for word with your profile on this computer; the result never leaves it.")}</dd>
        <dt className="text-slate-600">{t("你让发的？", "Asked for it?")}</dt>
        <dd>{t("如果是你让它发的：Open JobHunt 不替你发，你可以自己发。", "If you asked for this: Open JobHunt won't send it, but you can send it yourself.")}</dd>
      </>}
      <dt className="text-slate-600">{t("记录编号", "Record no.")}</dt><dd className="tabular-nums" data-log-rows>{rowsText(t, i)}</dd>
      {isRun(i) && <><dt className="text-slate-600">{t("运行编号", "Run id")}</dt><dd><CopyRun id={i.id} /><div className="mt-1"><ExportLog run={i.id} /></div></dd></>}
    </dl>
  );
}

export default async function AiLog({ searchParams }: PageProps<"/ai-log">) {
  const user = await requireUser();
  await ensureProfile(user.id);
  const { locale, t } = await getT();
  const sp = await searchParams;
  const one = (k: string) => { const v = sp[k]; return typeof v === "string" ? v : undefined; };
  const chipId = CHIPS.some((c) => c.id === one("who")) ? one("who")! : "";
  const days = DAYS.find((d) => String(d) === one("days")) ?? 7;
  const undoable = one("undoable") === "1";
  const job = Number(one("job")) > 0 ? Math.floor(Number(one("job"))) : undefined;
  const pageNo = Number(one("page")) > 1 ? Math.floor(Number(one("page"))) : 1;
  // The profile's time zone only decides which day a line belongs to ("today", "take back today's"); a time of day is always
  // written in this computer's zone (LOCAL_ZONE), as in the bars at the top (/api/guard/state timeZone): the profile's zone
  // always has a value (profiles.timezone is not null) and the user cannot see or change it.
  const tz = safeZone((await getProfile(user.id))?.timezone);
  const now = new Date();
  const today = dayKey(now.toISOString(), tz), yesterday = dayKey(new Date(now.getTime() - 86400_000).toISOString(), tz);

  const who = CHIPS.find((c) => c.id === chipId)?.who;
  const outcome = OUTCOMES.find((o) => o === one("result")), tool = CLIENTS.find((c) => c === one("tool"));
  // what was typed: a record number (#1271) or a run id looks through the whole log; anything else is a company or a job, whose number is
  // looked up among the user's jobs first (the log has no names)
  const typed = (one("q") ?? "").trim().slice(0, 80);
  const looks: Parameters<typeof guard.listRuns>[0][] = !typed ? [{}] : [];
  if (/^#?\d{1,9}$/.test(typed)) looks.push({ entry: Number(typed.replace("#", "")) });
  if (/^[A-Za-z0-9_-]{12}$/.test(typed)) looks.push({ run: typed });
  if (typed && !typed.startsWith("#")) looks.push({ jobs: await jobsNamed(user.id, typed).catch(() => []) });
  // "today" asks for the last two days and keeps today's; "stopped & blocked" reads every page and keeps those
  const wantAll = chipId === "stops" || days === 1;
  let items: RunItem[] = [], total = 0, pageSize = 50, capped = false, sum: Sum | null = null;
  for (const look of looks) {
    const cond = { who, days: days === 1 ? 2 : days, undoable, job, outcome, tool, ...look };
    try {
      if (wantAll) {
        items = [];
        for (let p = 1; p <= 10; p++) {
          const r = await guard.listRuns({ ...cond, page: p, size: 2000 });
          items.push(...(r.items as RunItem[])); capped = r.capped;
          if (p * r.pageSize >= r.total) break;
        }
        // (a number or an id was asked for: it is shown whatever day it is from)
        if (days === 1 && look?.entry === undefined && look?.run === undefined) items = items.filter((i) => dayKey(i.at, tz) === today);
        if (chipId === "stops") items = items.filter(isStopLike);
        total = items.length; sum = sumOf(items);
        items = items.slice((pageNo - 1) * pageSize, pageNo * pageSize);
      } else {
        const r = await guard.listRuns({ ...cond, page: pageNo });
        items = r.items as RunItem[]; total = r.total; pageSize = r.pageSize; sum = r.sum; capped = r.capped;
      }
    } catch { items = []; }
    if (total) break;
  }
  const aiStopped = guard.stopState().stopped;
  const verify = (await guard.verify().catch(() => null)) as VerifyAnswer | null;
  const todayCan = await guard.listRuns({ days: 2, undoable: true }).then((r) => (r.items as LogItem[]).filter((i) => dayKey(i.at, tz) === today)).catch(() => [] as LogItem[]);
  const todayAny = await guard.listRuns({ days: 2 }).then((r) => (r.items as LogItem[]).some((i) => dayKey(i.at, tz) === today && i.who !== "user" && i.who !== "system")).catch(() => false);

  // take-back and "不撤了" lines name the run they are about: find those runs (older pages too, up to 30 days)
  const runs = new Map<string, LogItem>([...items, ...todayCan].map((i) => [i.id, i]));
  const want = () => items.some((i) => i.targetRun && !runs.has(i.targetRun));
  if (want()) {
    try {
      for (let p = 1; p <= 10 && want(); p++) {
        const r = await guard.listRuns({ days: 30, page: p, size: 2000 });
        for (const i of r.items as LogItem[]) if (!runs.has(i.id)) runs.set(i.id, i);
        if (p * r.pageSize >= r.total) break;
      }
    } catch { /* the line falls back to the general words */ }
  }
  const targetOf = (i: LogItem) => (i.targetRun ? runs.get(i.targetRun) : undefined);

  // the jobs' names (the log has only their numbers)
  // (a mark-to-apply command can name several jobs at once: all of them, not only the first)
  const several = (i: LogItem | undefined) => (i && /^jobs_(?:un)?want$/.test(i.action) && (i.detail?.jobIds.length ?? 0) > 1 ? i.detail!.jobIds : []);
  const ids = [...new Set([...items, ...todayCan, ...items.map(targetOf)].flatMap((i) => [i?.jobId, ...several(i)]).filter((x): x is number => !!x)), ...(job ? [job] : [])];
  const names = new Map<number, string>(), there = new Set<number>();
  for (const id of ids) {
    const c = await cardView(user.id, id).catch(() => null);
    if (c) there.add(id);
    // the same words as the list at the top: a job with no name left is a removed one
    names.set(id, c ? listJobName(t, jobOf(c), id) : goneJob(t, id));
  }
  const nameOf = (i: LogItem) => {
    const many = several(i);
    if (many.length) return many.map((id) => names.get(id) ?? goneJob(t, id)).join(t("、", ", "));
    return i.jobId ? names.get(i.jobId) ?? goneJob(t, i.jobId) : "";
  };
  // a line that is still running: the step it is at now (writing, checking), which the guard keeps in memory and never logs
  const steps = new Map<string, string>();
  if ([...items, ...todayCan].some((i) => i.result === "running")) {
    const now = await guard.status().catch(() => null);
    for (const r of now?.running ?? []) if (r.step) steps.set(r.runId, r.step);
  }
  const stepOf = (i: LogItem) => (i.result === "running" ? steps.get(i.id) ?? null : null);
  const lineOf = (i: LogItem) => {
    const tg = targetOf(i);
    return actionText(t, { ...i, step: stepOf(i) }, nameOf(i), tg ? actionText(t, tg, nameOf(tg)) : "");
  };

  // the popup's lines, each with its time; lines that would still read the same are numbered in the order they happened
  const timed = todayCan.map((i) => ({ i, line: lineOf(i), at: clock(locale, i.ranAt && !Number.isNaN(Date.parse(i.ranAt)) ? i.ranAt : i.at, LOCAL_ZONE) }));
  const popupLines = timed.map(({ i, line, at }) => {
    const twins = timed.filter((o) => o.line === line && o.at === at).map((o) => o.i).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.at.localeCompare(b.at));
    if (twins.length < 2) return `${at} · ${line}`;
    const k = twins.indexOf(i) + 1;
    return `${at} · ${line}${t(`（第 ${k} 次）`, ` (${k} of ${twins.length})`)}`;
  });

  // what taking back all of today would leave empty: a profile set up today (its onboarding stamp was written today),
  // or experience that is all from today
  const todayCols = todayCan.flatMap((i) => i.detail?.tables.find((x) => x.table === "profiles")?.columns ?? []);
  const factsToday = todayCan.reduce((n, i) => n + (i.detail?.tables.find((x) => x.table === "facts")?.added ?? 0), 0);
  const factsNow = factsToday ? await getFacts(user.id).then((f) => f.length).catch(() => Infinity) : Infinity;
  const clears = clearsText(t, { profile: todayCols.includes("onboarded_at"), facts: factsToday > 0 && factsToday >= factsNow });

  const href = (o: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    const all = { who: chipId || undefined, days: days === 7 ? undefined : days, undoable: undoable ? 1 : undefined, job, result: outcome, tool, q: typed || undefined, ...o };
    for (const [k, v] of Object.entries(all)) if (v !== undefined && v !== "" && v !== 0) q.set(k, String(v));
    const s = q.toString();
    return s ? `/ai-log?${s}` : "/ai-log";
  };
  const filtered = !!(chipId || undoable || job || days !== 7 || pageNo > 1 || outcome || tool || typed);
  const badRow = verify?.firstBad && !verify.backupMissing ? verify.firstBad.id : null;
  const isBad = (i: RunItem) => badRow !== null && i.rows.includes(badRow);
  const v = verifyText(t, verify, verify?.firstBad?.at ? `${dayKey(verify.firstBad.at, LOCAL_ZONE)} ${clock(locale, verify.firstBad.at, LOCAL_ZONE)}` : undefined);

  // group by day
  const groups: { key: string; rows: RunItem[] }[] = [];
  for (const i of items) { const k = dayKey(i.at, tz); const g = groups.at(-1); if (g?.key === k) g.rows.push(i); else groups.push({ key: k, rows: [i] }); }

  return (
    <div className={page.work}>
      {/* on a phone the export and the undo of a whole day come after what the page is for, not right under the title */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-x-4">
        <div className="min-w-0 sm:flex-1">
          <h1 className="text-xl font-semibold">{t("AI 记录", "AI activity")}</h1>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">
            {logIntro(t)}
          </p>
          <details className="mt-1 max-w-2xl text-sm text-slate-600">
            <summary className="inline-flex min-h-10 cursor-pointer items-center font-medium text-slate-700 sm:min-h-0">{t("撤回能撤什么 ▸", "What can be taken back ▸")}</summary>
            <p className="mt-1 leading-6">{t("撤回会把 AI 改的东西改回去，记录本身不删。两样撤不回：已经提交给公司的申请；写材料时已经发给你的 AI 服务商（Anthropic 或 OpenAI）的内容。token 是 AI 用量的单位：走订阅时算在你的订阅里，走 API 时按它收费。",
              "Taking back undoes what AI changed; the record itself stays. Two things can't be taken back: applications already sent to a company, and what was already sent to your AI provider (Anthropic or OpenAI) while writing. Tokens measure AI use: on your plan they count against it; on the API they are what you pay for.")}</p>
          </details>
        </div>
        {/* -mt-1.5: the 40px buttons centred on the title's 28px line */}
        <div className="flex flex-col gap-2 sm:-mt-1.5 sm:flex-row sm:items-start">
          {/* "Stop all AI" is in the header, as on every page: not a second one here (docs/specs/AI底线_设计.md 2.2) */}
          {/* each with its time: two updates of the same job read the same otherwise */}
          <ExportLog days={days} />
          {todayAny && <UndoToday lines={popupLines} clears={clears} />}
        </div>
      </div>
      {v.tone === "bad"
        ? <div role="alert" className={`mt-3 max-w-2xl ${box.error}`} data-verify="bad">
            <p>{v.text}{verify?.firstBad && !verify.backupMissing && <> <a href={`/ai-log?q=%23${verify.firstBad.id}`} className="font-medium underline underline-offset-2">{t("跳到那一条", "Go to that entry")}</a></>}</p>
            {verify?.backupMissing && <RestartBackup />}
          </div>
        : <p className={`mt-2 text-sm ${v.tone === "good" ? "text-emerald-700" : "text-slate-600"}`} data-verify={v.tone}>{v.text}{v.tone === "plain" && <> <Link href="/ai-log" className={link}>{t("再核对一次", "Check again")}</Link></>}</p>}

      {/* a plain form: what is chosen goes in the address, as before, so a filtered list can be kept or gone back to */}
      <form action="/ai-log" role="search" aria-label={t("搜索和筛选", "Search and filters")} className="mt-4 grid gap-3 sm:grid-cols-4" data-log-filters>
        {job && <input type="hidden" name="job" value={job} />}
        <label className="block text-sm text-slate-700 sm:col-span-4">{t("搜公司、岗位或记录编号", "Search a company, a job or a record number")}
          <input name="q" type="search" defaultValue={typed} maxLength={80} autoComplete="off" className={`mt-1 ${field}`} />
        </label>
        <label className="block text-sm text-slate-700">{t("做的事", "What")}
          <select name="who" defaultValue={chipId} className={`mt-1 ${field}`}>{CHIPS.map((c) => <option key={c.id} value={c.id}>{chipText(t, c.id)}</option>)}</select>
        </label>
        <label className="block text-sm text-slate-700">{t("结果", "Result")}
          <select name="result" defaultValue={outcome ?? ""} className={`mt-1 ${field}`}><option value="">{t("全部", "All")}</option>{OUTCOMES.map((o) => <option key={o} value={o}>{outcomeText(t, o)}</option>)}</select>
        </label>
        <label className="block text-sm text-slate-700">{t("工具", "Tool")}
          <select name="tool" defaultValue={tool ?? ""} className={`mt-1 ${field}`}><option value="">{t("全部", "All")}</option>{CLIENTS.map((c) => <option key={c} value={c}>{clientName(c)}</option>)}</select>
        </label>
        <label className="block text-sm text-slate-700">{t("时间", "Time")}
          <select name="days" defaultValue={String(days)} className={`mt-1 ${field}`}>{DAYS.map((d) => <option key={d} value={d}>{dayText(t, d)}</option>)}</select>
        </label>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:col-span-4">
          <label className="inline-flex min-h-10 items-center gap-2 text-sm text-slate-700"><input type="checkbox" name="undoable" value="1" defaultChecked={undoable} className="size-4" />{t("只看能撤回的", "Only what can be taken back")}</label>
          <button type="submit" className={btn.secondary}>{t("查看", "Show")}</button>
          {filtered && <Link href="/ai-log" className={`text-sm ${link}`}>{t("清掉条件", "Clear")}</Link>}
        </div>
      </form>
      {sum && sumText(t, sum, capped) && <p className="mt-3 text-sm text-slate-700" data-log-sum>{sumText(t, sum, capped)}</p>}
      {job && <p className="mt-3 text-sm text-slate-700">{t(`只看 ${names.get(job)}`, `Only ${names.get(job)}`)} · <Link href={href({ job: undefined, page: undefined })} className={link}>{t("看全部", "See all")}</Link></p>}

      {!items.length && (filtered
        ? <p className="mt-6 text-sm text-slate-600" data-log-none>{typed ? nothingFound(t) : t("这个筛选下没有记录。", "Nothing under this filter.")} <Link href="/ai-log" className={link}>{t("看全部", "See all")}</Link></p>
        : <div className={`mt-6 ${empty.frame}`}>
            <p className={empty.title}>{t("还没有 AI 记录", "No AI activity yet")}</p>
            <p className={empty.text}>{logEmpty(t)}</p>
            <Link href="/library" className={`mt-4 ${btn.primary}`}>{t("去岗位库", "Go to the job library")}</Link>
          </div>)}

      {groups.map((g) => (
        <section key={g.key} className="mt-6">
          <h2 className="text-base font-semibold text-slate-900">{dayLabel(t, locale, g.key, today, yesterday)}</h2>
          <ul className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200">
            {foldLooks(g.rows).map((fold) => {
              const lines = fold.map((i) => {
              const line = lineOf(i);
              const meta = metaText(t, { ...i, started: startedTag(t, i.trigger) });
              const right = undoStateText(t, i);
              const bad = isBad(i);
              const end3 = isRun(i) ? outcomeOf(i) : null;
              // how long it took; for one that still runs, how long it has been at it (a sleeping computer makes it longer: shown as it is)
              const took = end3 === "running" ? durationText(t, now.getTime() - Date.parse(i.at)) : durationText(t, i.ms);
              const failed = end3 ? failedText(t, i) : "", way = nextWay(t, i, { job: !!i.jobId && there.has(i.jobId), aiStopped }), changed = changedText(t, i);
              // the time shown is when it really ran (ranAt, for a line written down afterwards), else when it was recorded
              const ran = i.ranAt && !Number.isNaN(Date.parse(i.ranAt)) ? i.ranAt : null;
              const time = clock(locale, ran ?? i.at, LOCAL_ZONE);
              const end = ran && i.ranEndAt && !Number.isNaN(Date.parse(i.ranEndAt)) ? clock(locale, i.ranEndAt, LOCAL_ZONE) : "";
              return (
                <li key={i.id} id={i.seq ? `seq-${i.seq}` : undefined} className={`scroll-mt-24 px-4 py-3 ${bad ? "border-l-4 border-rose-600" : ""}`} data-log-row={i.id}>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-4">
                    <p className="hidden shrink-0 text-sm text-slate-600 tabular-nums sm:block sm:w-16" data-log-time>{time}</p>
                    <div className="min-w-0 flex-1">
                      <div className="sm:flex sm:items-start sm:justify-between sm:gap-4">
                      <p className="min-w-0 break-words text-sm text-slate-900">
                        <span className="text-slate-600 tabular-nums sm:hidden">{time} · </span>
                        {bad && <span className="mr-2 inline-flex items-center rounded bg-rose-50 px-1.5 py-0.5 text-xs font-medium text-rose-800">{t("从这里开始对不上", "Mismatch starts here")}</span>}
                        {i.action === "stop" && !i.jobId && !i.scope?.kind && <span aria-hidden>■ </span>}{line}
                      </p>
                      {end3 && <p className="shrink-0 text-sm text-slate-700" data-log-result={end3}>
                        <span className={end3 === "done" ? "text-emerald-700" : end3 === "failed" ? "font-medium text-rose-700" : ""}><span aria-hidden>{outcomeMark(end3)}</span>{outcomeText(t, end3)}</span>
                        {took && <> · <span className="tabular-nums">{end3 === "running" ? t(`已经 ${took}`, `${took} so far`) : took}</span></>}
                      </p>}
                      </div>
                      {failed && <p className="break-words text-sm text-slate-700" data-log-failed>{failed}</p>}
                      {way && <p className="text-sm text-slate-700" data-log-next>{t("下一步：", "Next: ")}{way.href ? (way.away ? <a href={way.href} target="_blank" rel="noreferrer" className={link}>{way.text}</a> : <Link href={way.href} className={link}>{way.text}</Link>) : way.text}</p>}
                      {changed && <p className="break-words text-sm text-slate-700" data-log-changed>{changed}</p>}
                      {/* the second line carries "Details": the line of who / usage and the way to open more, in one */}
                      <details className="group mt-0.5 text-sm">
                        <summary className="flex min-h-10 cursor-pointer list-none flex-wrap items-center gap-x-2 text-slate-600 sm:min-h-0 [&::-webkit-details-marker]:hidden">
                          {meta && <span className="break-words">{meta}</span>}
                          <span className="text-blue-700 underline underline-offset-2">{t("详情", "Details")}<span aria-hidden className="group-open:hidden"> ▸</span><span aria-hidden className="hidden group-open:inline"> ▾</span></span>
                        </summary>
                        <Details t={t} i={i} when={`${ran ? dayKey(ran, LOCAL_ZONE) : dayKey(i.at, LOCAL_ZONE)} ${time}${end && end !== time ? `–${end}` : ""}`} logged={ran && clock(locale, i.at, LOCAL_ZONE) !== time ? `${dayKey(i.at, LOCAL_ZONE)} ${clock(locale, i.at, LOCAL_ZONE)}` : undefined} />
                        {!!i.steps.length && <Steps t={t} i={i} locale={locale} />}
                      </details>
                    </div>
                    {/* -mt-1.5: 32px links and buttons centred on the 20px first line; a plain word is as high as them */}
                    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 empty:hidden sm:-mt-1.5 sm:justify-end">
                      {!!i.detail && isRun(i) && <Link href={`/changes/${encodeURIComponent(i.id)}`} data-log-see={i.id} className={`inline-flex min-h-10 items-center text-sm sm:min-h-8 ${link}`}>{t("看改了什么", "See what changed")}</Link>}
                      {i.undo === "can"
                        ? <UndoButton runId={i.id} line={line} />
                        : right && (i.action === "api_on" || i.action === "api_off"
                          ? <Link href="/settings#billing" className={`inline-flex items-center text-sm sm:min-h-8 ${link}`}>{right}</Link>
                          : <span className={`inline-flex items-center text-sm sm:min-h-8 ${i.result === "blocked" ? "text-emerald-700" : "text-slate-600"}`}>{right}</span>)}
                    </div>
                  </div>
                </li>
              );
              });
              // looks in a row that changed nothing: one line, opened it has every one of them (open by itself when the check points at one)
              return lines.length < 2 ? lines[0] : (
                <li key={`fold-${fold[0].id}`} data-log-fold={fold.length}>
                  <details open={fold.some(isBad) || undefined} className="group/fold">
                    <summary className="flex min-h-10 cursor-pointer list-none flex-wrap items-baseline gap-x-4 px-4 py-3 text-sm text-slate-700 [&::-webkit-details-marker]:hidden">
                      <span className="text-slate-600 tabular-nums sm:w-16">{clock(locale, fold[0].at, LOCAL_ZONE)}</span>
                      <span className="min-w-0 flex-1 break-words">{lookedText(t, fold.length)}</span>
                      <span className="text-blue-700 underline underline-offset-2"><span className="group-open/fold:hidden">{t("展开 ▸", "Open ▸")}</span><span className="hidden group-open/fold:inline">{t("收起 ▾", "Close ▾")}</span></span>
                    </summary>
                    <ul className="divide-y divide-slate-200 border-t border-slate-200 bg-white">{lines}</ul>
                  </details>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {total > pageNo * pageSize || pageNo > 1 ? (
        <nav aria-label={t("翻页", "Pages")} className="mt-6 flex flex-wrap justify-center gap-2">
          {pageNo > 1 && <Link href={href({ page: pageNo - 1 > 1 ? pageNo - 1 : undefined })} className={btn.secondary}>{t("新一些的 50 条", "Newer 50")}</Link>}
          {total > pageNo * pageSize && <Link href={href({ page: pageNo + 1 })} className={btn.secondary}>{t("再看 50 条", "Show 50 more")}</Link>}
        </nav>
      ) : null}
    </div>
  );
}
