"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { companyWord } from "@/components/company";
import { btn, focusRing, tag } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { send } from "@/lib/labels";
import type { Proposal, TrackItem } from "@/lib/track-core";
import { Proposals } from "./Proposals";
import { foldCookie, mailFromText, mailMoveText, reminderText, STAGE, titleWord, unsureHint, unsureTag, UPDATES_JUMP } from "./track-text";

// "最新动态" on Applications (Zane 2026-12-22: "邮件同步之后的更新提醒不要一次全展开，应该是在一个固定的框/卡片里可以自己下拉"):
// everything that came in or needs a look sits in ONE card of a fixed height, scrolled inside, never pushing the list down:
//   要你选   the emails the program would not decide alone (one press each, can be undone)
//   邮件改的 the jobs an email changed by itself in the last days (each with its own Undo)
//   该跟进   the dates that are close or past, the jobs with no news for weeks
// The three are tabs; the first one with something in it is open. The card is not drawn when all three are empty.

export type UpdatesTab = "pick" | "mail" | "remind";
const TABS: UpdatesTab[] = ["pick", "mail", "remind"];

/** folded: the card is folded to its one line (the title and the three tabs), as the user left it (UPDATES_COOKIE, read by the page). */
export function Updates({ locale, proposals, stageAt, rows, today, tz, onJump, onUndoMail, folded: foldedAtFirst = false }: {
  locale: Locale; proposals: Proposal[]; stageAt: Record<number, string>; rows: TrackItem[]; today: string; tz: string;
  onJump: (id: number) => void; onUndoMail: (i: TrackItem, fromCard: boolean) => Promise<void>; folded?: boolean;
}) {
  const t = tFor(locale);
  const router = useRouter();
  // a change the email check made, only while the job is still where the email put it (the same rule as the row's tag)
  const mailRows = rows.filter((i) => i.mail_change && i.mail_change.to === i.stage)
    .sort((a, b) => (b.mail_change!.at > a.mail_change!.at ? 1 : b.mail_change!.at < a.mail_change!.at ? -1 : a.id - b.id));
  const remind = rows.filter((i) => i.reminder);
  const count: Record<UpdatesTab, number> = { pick: proposals.length, mail: mailRows.length, remind: remind.length };
  const first = TABS.find((k) => count[k] > 0) ?? "pick";
  // once the user touched the card (a tab, a button, the keyboard inside it) its tab stays, also when that tab empties (the
  // last pick answered: its Undo stays in view); before that the first one with something in it follows the data
  const [chosen, setChosen] = useState<UpdatesTab | null>(null);
  const shown = chosen ?? first;
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");   // what "wait two more weeks" did
  const card = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Record<UpdatesTab, HTMLButtonElement | null>>({ pick: null, mail: null, remind: null });
  // the picks answered just now stay in their tab with their Undo (Proposals keeps them): the card stays for them
  // (once there was one, a pick answered by a refresh later still keeps the card)
  const [keepPick, setKeepPick] = useState(proposals.length > 0);
  if (proposals.length > 0 && !keepPick) setKeepPick(true);

  // "收起 / 展开" (Zane 2026-12-23): folded, only the line of the title and the tabs is left; the choice is kept for the next visit
  const [folded, setFoldedNow] = useState(foldedAtFirst);
  const setFolded = useCallback((on: boolean) => { setFoldedNow(on); document.cookie = foldCookie(on); }, []);
  const shownNow = useRef(shown);
  useEffect(() => { shownNow.current = shown; }, [shown]);
  const open = useCallback((k: UpdatesTab, scroll = false) => {
    // another tab starts at its top, not where the last one was scrolled to
    if (k !== shownNow.current && scroller.current) scroller.current.scrollTop = 0;
    setNote("");
    setChosen(k);
    // a tab pressed, or a link to it (the email line, a row's "an email needs you"): the card opens
    setFolded(false);
    if (scroll) window.setTimeout(() => {
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      card.current?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
      tabRefs.current[k]?.focus({ preventScroll: true });
    }, 0);
  }, [setFolded]);
  // "#confirm" (the row's "an email needs you ↑", the email line at the top) opens the picks; the line's "N updated" opens
  // the email changes (UPDATES_JUMP event)
  useEffect(() => {
    const fromHash = () => { if (location.hash === "#confirm") open("pick", true); };
    const fromJump = (e: Event) => { const k = (e as CustomEvent).detail; if (TABS.includes(k)) open(k, true); };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    window.addEventListener(UPDATES_JUMP, fromJump);
    return () => { window.removeEventListener("hashchange", fromHash); window.removeEventListener(UPDATES_JUMP, fromJump); };
  }, [open]);

  if (count.pick + count.mail + count.remind === 0 && !keepPick && !chosen) return null;

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = TABS.indexOf(shown);
    const to = e.key === "ArrowRight" ? TABS[(i + 1) % 3] : e.key === "ArrowLeft" ? TABS[(i + 2) % 3] : e.key === "Home" ? TABS[0] : e.key === "End" ? TABS[2] : null;
    if (!to) return;
    e.preventDefault();
    open(to);
    tabRefs.current[to]?.focus();
  }
  async function snooze(i: TrackItem) {
    setBusy(i.id);
    setErr("");
    const r = await send(`/api/track/cards/${i.id}`, { action: "snooze" });
    setBusy(null);
    if (r.ok) setNote(t(`好的，${companyWord(t, i.company)} 先不提醒了；再过两周还没消息会再提醒你。`, `OK. No reminder for ${companyWord(t, i.company)} for now; if there's still no news in two weeks, it comes back.`));
    if (!r.ok) { setErr(r.code === "network" ? t("网络不通，请检查网络后再试一次。", "No connection. Check your network and try again.") : t("没存上，请再试一次。", "Not saved. Please try again.")); return; }
    router.refresh();
  }

  const name = (k: UpdatesTab) => k === "pick" ? t("待你选", "To pick") : k === "mail" ? t("邮件自动改的", "Changed from email") : t("该跟进", "Follow up");
  const foot = shown === "pick" ? t("拿不准就去邮箱按日期和标题找到那封信看一眼。选了也能撤销。", "Not sure? Find the email by its date and subject. You can undo a choice.")
    : shown === "mail" ? t("最近 7 天你的 AI 读邮件后直接改好的。不对就点撤销，以后那封信不会再改它。", "What your AI changed from your email in the last 7 days. Wrong? Undo it, and that email won't change it again.")
    : t("点一行，跳到下面那个岗位并展开。", "Click one to jump to it below and open it.");
  const row = "flex items-start gap-3 px-4 py-2.5";

  return (
    <section ref={card} id="updates" data-updates aria-labelledby="updates-title"
      onPointerDownCapture={() => { if (chosen === null) setChosen(shown); }} onKeyDownCapture={() => { if (chosen === null) setChosen(shown); }} className="mt-5 scroll-mt-20 overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className={`flex flex-wrap items-end justify-between gap-x-4 px-4 pt-3 ${folded ? "" : "border-b border-slate-200"}`}>
        {/* the title, the tabs' words and "收起" on one middle line (the tabs reach 1px under the line: -mb-px) */}
        <h2 id="updates-title" className="pb-2.5 text-sm font-semibold text-slate-900 sm:pb-2">{t("最新动态", "Updates")}</h2>
        <div className="flex min-w-0 items-end gap-2">
        <div role="tablist" aria-label={t("最新动态", "Updates")} onKeyDown={onKey} className="-mb-px flex gap-1 overflow-x-auto">
          {TABS.map((k) => {
            // folded, no tab is drawn as the open one: the line reads as a summary of the three counts
            const on = shown === k;
            const lit = on && !folded;
            const n = count[k];
            return (
              <button key={k} ref={(el) => { tabRefs.current[k] = el; }} type="button" role="tab" id={`updates-tab-${k}`} aria-selected={on} aria-controls={`updates-panel-${k}`}
                tabIndex={on ? 0 : -1} onClick={() => open(k)} data-updates-tab={k}
                className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-md border-b-2 px-2.5 text-sm transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600 motion-reduce:transition-none sm:min-h-9 ${lit ? "border-blue-700 font-medium text-slate-900" : "border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900"}`}>
                {name(k)}
                <span className={`min-w-5 rounded-full px-1.5 text-center text-xs leading-5 tabular-nums ${n === 0 ? "bg-slate-100 text-slate-600" : k === "pick" ? "bg-amber-100 text-amber-900" : lit ? "bg-blue-100 text-blue-900" : "bg-slate-100 text-slate-700"}`}>{n}</span>
              </button>
            );
          })}
        </div>
        <button type="button" onClick={() => setFolded(!folded)} aria-expanded={!folded} aria-controls="updates-body" data-updates-fold
          className={`inline-flex min-h-10 shrink-0 items-center gap-1 rounded-md px-2 text-sm text-slate-600 hover:bg-slate-100 hover:text-slate-900 sm:mb-0.5 sm:min-h-8 ${focusRing}`}>
          {folded ? t("展开", "Show") : t("收起", "Hide")}<span aria-hidden className="text-xs">{folded ? "▾" : "▴"}</span>
        </button>
        </div>
      </div>
      <div id="updates-body" hidden={folded}>

      {/* one height for every tab, scrolled inside: however many emails came, the list below stays where it is */}
      <div ref={scroller} className="scroll-shade max-h-[min(22rem,45vh)] overflow-y-auto overscroll-contain sm:max-h-[min(22rem,55vh)]" data-updates-scroll>
        <div role="tabpanel" id="updates-panel-pick" aria-labelledby="updates-tab-pick" hidden={shown !== "pick"} tabIndex={0} className="focus:outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600">
          <Proposals locale={locale} proposals={proposals} today={today} stageAt={stageAt} tz={tz} inCard />
        </div>

        <div role="tabpanel" id="updates-panel-mail" aria-labelledby="updates-tab-mail" hidden={shown !== "mail"} tabIndex={0} className="focus:outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600">
          {mailRows.length === 0 ? <p className="px-4 py-6 text-center text-sm text-slate-500">{t("最近 7 天邮件没有改过岗位。", "No job was changed by email in the last 7 days.")}</p> : (
            <ul className="divide-y divide-slate-100">
              {mailRows.map((i) => {
                const mc = i.mail_change!;
                const from = mailFromText(t, mc, today);
                return (
                  <li key={i.id} className={row} data-mail-change={mc.id}>
                    <div className="min-w-0 flex-1">
                      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm">
                        <button type="button" onClick={() => onJump(i.id)} className={`min-w-0 truncate rounded-sm text-left font-medium text-slate-900 hover:underline ${focusRing}`}
                          aria-label={t(`看这个岗位：${companyWord(t, i.company)} · ${titleWord(t, i.title)}`, `Show this job: ${companyWord(t, i.company)} · ${titleWord(t, i.title)}`)}>
                          {companyWord(t, i.company)}</button>
                        <span className="min-w-0 truncate text-slate-600">{titleWord(t, i.title)}</span>
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                        <Move locale={locale} from={mc.from} to={mc.to} />
                        {from && <span className="min-w-0 break-words">{from}</span>}
                        {mc.unsure && <><span className={tag.attention} title={unsureHint(t)}>{unsureTag(t)}</span><span className="sr-only">{t("：", ": ")}{unsureHint(t)}</span></>}
                      </p>
                    </div>
                    <button type="button" disabled={busy !== null} data-mail-change-undo
                      onClick={async () => { setBusy(i.id); await onUndoMail(i, true); setBusy(null); }}
                      aria-label={t(`撤销邮件自动改的：${companyWord(t, i.company)} · ${titleWord(t, i.title)}`, `Undo the change from email: ${companyWord(t, i.company)} · ${titleWord(t, i.title)}`)}
                      className={`${btn.text} mt-0.5 shrink-0 text-sm`}>{busy === i.id ? t("正在撤销…", "Undoing…") : t("撤销", "Undo")}</button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div role="tabpanel" id="updates-panel-remind" aria-labelledby="updates-tab-remind" hidden={shown !== "remind"} tabIndex={0} data-follow-up className="focus:outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600">
          {remind.length === 0 ? <p className="px-4 py-6 text-center text-sm text-slate-500">{t("现在没有要跟进的。", "Nothing to follow up right now.")}</p> : (
            <ul className="divide-y divide-slate-100">
              {remind.map((i) => {
                const due = i.reminder?.kind !== "quiet";
                return (
                  <li key={i.id} className={`${row} items-center`}>
                    {/* the whole text is the button that jumps to the row: a › at the end and a light line on hover say so */}
                    <button type="button" onClick={() => onJump(i.id)} className={`group flex min-w-0 flex-1 items-center gap-3 rounded-md text-left ${focusRing}`}
                      aria-label={`${companyWord(t, i.company)} · ${titleWord(t, i.title)}${t("：", ": ")}${reminderText(t, i, today)}`}>
                      <span aria-hidden className={`size-2 shrink-0 rounded-full ${i.reminder?.kind === "due_past" ? "bg-rose-500" : due ? "bg-amber-500" : "bg-slate-300"}`} />
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm">
                          <span className="font-medium text-slate-900 group-hover:underline">{companyWord(t, i.company)}</span>
                          <span className="min-w-0 truncate text-slate-600">{titleWord(t, i.title)}</span>
                        </span>
                        <span className={`mt-0.5 block text-xs ${due ? "text-amber-800" : "text-slate-600"}`}>{reminderText(t, i, today)}</span>
                      </span>
                      <span aria-hidden className="shrink-0 text-slate-400 group-hover:text-slate-700">›</span>
                    </button>
                    {i.reminder?.kind === "quiet" && (
                      <button type="button" disabled={busy !== null} onClick={() => snooze(i)} className={`${btn.secondarySm} shrink-0`}>
                        {busy === i.id ? t("正在存…", "Saving…") : t("再等两周", "Wait two more weeks")}</button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {note && <p role="status" className="px-4 py-2 text-sm text-emerald-800" data-snooze-note>{note}</p>}
          {err && <p role="alert" className="px-4 pb-2 text-sm text-rose-700">{err}</p>}
        </div>
      </div>
      <p className="border-t border-slate-100 bg-slate-50/60 px-4 py-2 text-xs text-slate-600">{foot}</p>
      </div>
    </section>
  );
}

/** "已投 → 面试" as two small stage marks. A confirmation letter has no stage before: only "已投". */
function Move({ locale, from, to }: { locale: Locale; from: TrackItem["stage"] | null; to: TrackItem["stage"] }) {
  const t = tFor(locale);
  const mark = (s: TrackItem["stage"]) => <span className={`rounded px-1.5 py-0.5 font-medium ${STAGE[s].tone}`}>{t(STAGE[s].zh, STAGE[s].en)}</span>;
  return (
    <span className="inline-flex items-center gap-1">
      <span className="sr-only">{mailMoveText(t, { from, to })}</span>
      <span aria-hidden className="inline-flex items-center gap-1">{from && from !== to && <>{mark(from)}<span className="text-slate-400">→</span></>}{mark(to)}</span>
    </span>
  );
}
