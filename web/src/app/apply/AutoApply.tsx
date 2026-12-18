"use client";
import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { fillStopped } from "@/components/stage-text";
import { StepLink } from "@/components/StepLink";
import { btn, focusRing, link } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { InstallSteps } from "./ExtensionNote";
import { canFill, type AutoApply } from "./useAutoApply";

/** "打开链接" and "自动申请". The blue one is the one that works for this job: the extension's when it can fill the form, the
 *  link otherwise. They never change places. here: the job's own page, where "see materials" would lead to itself. */
export function ApplyButtons({ locale, a, size = "sm", here = false }: { locale: Locale; a: AutoApply; size?: "sm" | "md"; here?: boolean }) {
  const t = tFor(locale);
  const { job } = a;
  const name = job.company || job.title;
  const main = size === "md" ? btn.primary : btn.primarySm, other = size === "md" ? btn.secondary : btn.secondarySm;
  const fill = canFill(job);
  if (job.closed) return <span data-closed className="text-sm text-slate-600">{t("已下架", "Closed")}</span>;
  // "只生成材料": the extension fills nothing, so there is no 【自动申请】 to press. The way on is the one that was behind it:
  // the posting, opened by hand, and the materials with their answers to copy from.
  if (job.auth !== "fill" && !job.sample) {
    return (
      <div className="grid grid-cols-2 items-center gap-2 sm:flex">
        {job.posting
          ? <a data-posting href={job.posting} target="_blank" rel="noreferrer" onClick={a.openLink} onAuxClick={a.openLink} aria-label={t(`打开链接，自己填：${name}`, `Open link and fill it in yourself: ${name}`)} className={`${main} whitespace-nowrap`}>{t("打开链接，自己填 ↗", "Open link, fill it in ↗")}</a>
          : <span data-no-link className="text-sm text-slate-600">{t("没有链接", "No link")}</span>}
        {!here && <Link data-self-fill href={`/apply/${job.id}`} aria-label={t(`看材料和答案：${name}`, `See materials and answers: ${name}`)} className={`${other} whitespace-nowrap`}>{t("看材料和答案", "See materials and answers")}</Link>}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 items-center gap-2 sm:flex">
      {job.posting ? (
        <a data-posting href={job.posting} target="_blank" rel="noreferrer" onClick={a.openLink} onAuxClick={a.openLink} aria-label={t(`打开链接：${name}`, `Open link: ${name}`)} className={`${fill ? other : main} whitespace-nowrap`}>{t("打开链接 ↗", "Open link ↗")}</a>
      ) : here || fill ? <span data-no-link className="text-sm text-slate-600">{t("没有链接", "No link")}</span> : (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span data-no-link className="text-sm text-slate-600">{t("没有链接", "No link")}</span>
          <Link href={`/apply/${job.id}`} className={main}>{t("看材料", "See materials")}</Link>
        </span>
      )}
      <button type="button" data-auto={job.id} onClick={() => void a.start()} aria-busy={a.opening} aria-expanded={!!a.stop} aria-label={t(`自动申请：${name}`, `Auto-fill application: ${name}`)}
        className={`${fill ? main : other} whitespace-nowrap max-sm:px-1 ${a.opening ? "opacity-60" : ""}`}>{a.opening ? t("正在打开…", "Opening…") : t("自动申请", "Auto-fill application")}</button>
    </div>
  );
}

/** Why "自动申请" did not open the form: one reason, one main way on. It opens under the row, takes the keyboard, and gives it
 *  back when closed (the cross or Esc). onRemove: for a closed job. */
export function ApplyStop({ locale, a, here = false, onRemove, className = "" }: { locale: Locale; a: AutoApply; here?: boolean; onRemove?: () => void; className?: string }) {
  const t = tFor(locale);
  const { job, stop, close } = a;
  const box = useRef<HTMLDivElement>(null);
  const code = stop?.stop;
  useEffect(() => {
    if (!code) return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>("[data-main] a, [data-main] button") ?? [])];
    all.find((x) => x.offsetParent)?.focus();
  }, [code]);
  if (!code) return null;
  const shut = () => { close(); document.querySelector<HTMLElement>(`[data-auto="${job.id}"]`)?.focus(); };
  const refresh = () => window.location.reload();
  const small = `inline-flex min-h-10 items-center sm:min-h-8 ${link}`;
  // the posting, opened by hand: a pasted text has none
  const post = (text: string, look: string) => job.posting && <a href={job.posting} target="_blank" rel="noreferrer" onClick={a.openLink} onAuxClick={a.openLink} className={look}>{text}</a>;
  const self = post(t("打开链接，自己填", "Open link and fill it in myself"), small);
  const see = !here && <Link href={`/apply/${job.id}`} className={small}>{t("看材料和答案", "See materials and answers")}</Link>;
  const line = (text: string, main: ReactNode, rest: ReactNode, more: ReactNode = null) => ({ text, main, rest, more });
  const x = {
    closed: () => line(t("岗位已经下架，投不了了。", "This job has closed, so you can no longer apply."), onRemove && <button type="button" onClick={onRemove} className={btn.secondarySm}>{t("移除", "Remove")}</button>, see),
    account: () => line(t("这家要先注册账号，插件不代办。注册登录后，照着材料页的答案填。", "This company wants an account first, and the extension does not make one for you. Sign up, sign in, then use the answers with your materials."),
      (job.form ?? job.posting) ? <button type="button" onClick={() => void a.openAccount()} className={btn.primarySm}>{t("打开申请页 ↗", "Open the application page ↗")}</button> : null, see),
    cannot: () => line(job.posting ? t("插件填不了这家的表。材料页有每题的答案，复制过去就行。", "The extension cannot fill this company's form. The answers are with your materials: copy them over.")
      : t("这个岗位是贴文字加进来的，没有链接，插件打不开它的表。请自己打开那个网站，把材料页的答案复制过去。", "This job was added as text, without a link, so the extension cannot open its form. Open the site yourself and copy the answers from your materials."),
      post(t("打开链接 ↗", "Open link ↗"), btn.primarySm), see),
    issues: () => line(t("简历里有几处要先核对或改好，再填表。", "Some lines of the resume have to be checked or fixed first. Then fill in the form."),
      <Link href={`/apply/${job.id}#issues`} onClick={here ? close : undefined} className={btn.primarySm}>{t("去看 →", "See them →")}</Link>, post(t("打开链接", "Open link"), small)),
    materials: () => line(t("你选的是「只生成材料」，所以插件不填表。", "You chose \"materials only\", so the extension does not fill in forms."),
      <Link href="/settings#apply-auth" className={btn.primarySm}>{t("改授权 →", "Change it →")}</Link>, self),
    no_ext: () => line(t("还没装浏览器插件，没法自动填。装一次就行，约 1 分钟。", "The browser extension is not installed, so the form cannot be filled for you. You add it once; it takes about a minute."),
      // the extension lives in Chrome on a computer: a narrow window is offered the way that works there
      <><button type="button" onClick={refresh} className={`${btn.primarySm} max-lg:hidden`}>{t("装好了，刷新", "Added it, refresh")}</button><span className="lg:hidden">{post(t("打开链接 ↗", "Open link ↗"), btn.primarySm)}</span></>,
      <span className="max-lg:hidden">{self}</span>,
      <><p className="mt-1 lg:hidden">{t("插件只能装在电脑的 Chrome 里。", "The extension only works in Chrome on a computer.")}</p><InstallSteps locale={locale} className="mt-2 max-lg:hidden" /></>),
    old_ext: () => line(t("插件是旧版，不会标出要你核对的题，所以先不填。", "Your extension is an older version that does not mark the answers you should check, so it does not fill this form."),
      <button type="button" onClick={refresh} className={btn.primarySm}>{t("更新好了，刷新", "Updated it, refresh")}</button>, self,
      <p className="mt-1">{t("在 chrome://extensions 里点 Open JobHunt 的刷新按钮。", "In chrome://extensions, press the reload button of Open JobHunt.")}</p>),
    header: () => line(t("简历抬头还缺英文姓名或邮箱，填好才能投。", "Your resume header has no name in English letters or no email yet. Add them before you apply."),
      <Link href="/profile#header" className={btn.primarySm}>{t("去填 →", "Fill it in →")}</Link>, null),
    failed: () => line(t("没能交给插件，申请表没打开。", "It could not be handed to the extension, so the form was not opened."),
      <button type="button" onClick={stop?.again} className={btn.primarySm}>{t("再试一次", "Try again")}</button>, self),
    unsure: () => line(t("没能确认你的授权，所以先没打开。", "Could not confirm what you allow, so it was not opened."),
      <button type="button" onClick={stop?.again} className={btn.primarySm}>{t("再试一次", "Try again")}</button>, null),
    // AI is stopped (everything, all form filling, or this job): the stop's own sentence and where to resume; the bar is on this page
    stopped: () => {
      const why = fillStopped(t, stop?.halt ?? { level: "any", by: "web" });
      return line(why.text, <button type="button" onClick={stop?.again} className={btn.primarySm}>{t("恢复好了，再试一次", "Resumed it, try again")}</button>,
        <>{why.next.map((n) => n !== "retry" && <StepLink key={n.href} to={n} look={small} />)}{self}</>);
    },
  }[code]();
  return (
    <div ref={box} role="group" aria-label={t("为什么没打开申请表", "Why the form did not open")} data-stop={code} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); shut(); } }}
      className={`relative rounded-lg border border-amber-300 bg-amber-50 p-3 pr-12 text-sm text-amber-950 ${className}`}>
      <p role="alert">{x.text}</p>
      {x.more}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2"><span data-main className="contents">{x.main}</span>{x.rest}</div>
      <button type="button" onClick={shut} aria-label={t("关掉说明", "Close this explanation")} className={`absolute right-1 top-1 inline-flex h-10 w-10 items-center justify-center rounded-md text-lg leading-none text-slate-600 hover:bg-amber-100 sm:h-8 sm:w-8 ${focusRing}`}>×</button>
    </div>
  );
}
