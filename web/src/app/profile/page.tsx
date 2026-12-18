import { cookies } from "next/headers";
import Link from "next/link";
import { ensureProfile, requireUser } from "@/lib/auth";
import { baseKept, latestBase } from "@/lib/base";
import { factsOnFile, getProfile } from "@/lib/feed";
import { APPLY_AUTH, FUNCTION, lab, PLACES } from "@/lib/labels";
import { getT } from "@/lib/locale";
import { BASICS, MAX_FACTS, missingRequired } from "@/lib/required";
import { asCorrected, headerProblem, issuesNow, oldDateIn } from "@/lib/resume";
import { skillsIn } from "@/lib/vocab";
import type { Resume } from "@/lib/types";
import { quotaOf } from "@/lib/quota";
import { refreshView } from "@/lib/refresh";
import { NoticeLink } from "@/components/FirstUseNotice";
import { box, btn, link, page } from "@/components/ui";
import { applyAuth, applyAuthChosen } from "@/lib/apply-auth";
import { f1Work, f1WorkMissing } from "@/lib/work-auth";
import { legalFillOf } from "@/app/apply/form-pack";
import { ApplyAuthForm } from "@/components/ApplyAuthChoice";
import { VOLUNTARY_KEYS, voluntaryOf } from "@/lib/voluntary";
import { aiStart } from "@/components/stage-text";
import { BigCompanies } from "./BigCompanies";
import { ApiBilling } from "@/components/ApiBilling";
import { apiSwitchLive } from "@/components/guard-flags";
import { profileLogLine } from "@/components/guard-text";
import { guard } from "@/lib/guard";
import { aiTools } from "@/lib/tailor-run";
import { AiTool } from "./AiTool";
import { BaseResume } from "./BaseResume";
import { OPEN_COOKIE, readOpen } from "./open-sections";
import { Conditions, DailyGoal, Facts, Header } from "./ProfileForms";
import { OpenAll, ProfileSection, ProfileSections } from "./ProfileSections";
import { StandardAnswers } from "./StandardAnswers";

/** Things AI did in the last 7 days, and how many of them were a blocked attempt to send personal information out. */
async function weekOfLog() {
  let page = 1, blocked = 0, total = 0;
  for (; page <= 20; page++) {
    const r = await guard.listRuns({ days: 7, page });
    total = r.total;
    blocked += r.items.filter((i) => i.result === "blocked").length;
    if (page * r.pageSize >= r.total) break;
  }
  return { total, blocked };
}

// "我的档案": what the user looks for, the resume header, every fact (see, edit, delete, add), the base resume, and the
// settings. Each section shows in one line what is in it; one that lacks something required starts open.
export default async function Profile() {
  const user = await requireUser();
  await ensureProfile(user.id);
  const { locale, t } = await getT();
  // log, the AI activity line under "Your data": how many things AI did in 7 days and how many were blocked (codes only, nothing personal)
  // refresh: the big-company jobs (on or off, how far the day's download is)
  const [p0, onFile, quota, base, jar, ai, log, state, refresh] = await Promise.all([getProfile(user.id), factsOnFile(user.id), quotaOf(user.id), latestBase(user.id), cookies(), aiTools(user.id),
    weekOfLog().catch(() => null), guard.status().catch(() => null), refreshView()]);
  const p = p0!, facts = asCorrected(onFile);
  const check = (resume: Resume) => (base ? issuesNow({ ...baseKept(base), resume }, onFile, p, { skillsIn }) : []);
  const open = readOpen(jar.get(OPEN_COOKIE)?.value);
  const at = (id: string) => ({ id, open: open.includes(id) });
  const missing = missingRequired(p);
  const sep = t("、", ", ");

  const f1Open = f1WorkMissing(p.visa_status, p.onboarding);
  const lacks = [...missing.filter((m) => BASICS.some((b) => b.key === m.key)).map((m) => m[locale]),
    ...(f1Open ? [t("CPT 或 OPT 是否已批", "whether your CPT or OPT is approved")] : [])].join(sep);
  const some = (of: typeof PLACES, keys: string[] | null) => {
    const names = (keys ?? []).map((x) => lab(locale, of, x)).filter(Boolean);
    const two = names.slice(0, 2).join(sep);
    return two + (names.length > 2 ? t(/[\x21-\x7e]$/.test(two) ? " 等" : "等", " and more") : "");
  };
  const conditions = [some(FUNCTION, p.target_roles), some(PLACES, p.target_places),
    p.needs_sponsor ? t("需要担保", "needs sponsorship") : t("不需要担保", "no sponsorship needed")].filter(Boolean).join(" · ");
  const h = p.resume_header ?? {}, noHeader = headerProblem(h);
  const header = !missing.some((m) => m.key === "resume_header") ? ""
    : noHeader === "email" ? t("还差邮箱", "Email still needed")
    : (h.email ?? "").trim() ? t("还差英文姓名", "Name in English letters still needed") : t("还差英文姓名和邮箱", "Name in English letters and email still needed");
  const made = base && new Date(base.content.made_at).toLocaleDateString("en-CA", { timeZone: p.timezone ?? "America/New_York" });
  const auth = applyAuth(p.onboarding), legal = legalFillOf(p);
  const answers = VOLUNTARY_KEYS.length + [legal.authorized, legal.sponsor].filter(Boolean).length;
  const about = "mb-3 max-w-3xl text-sm text-slate-600";
  return (
    <div className={page.work}>
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 print:hidden">
        <h1 className="text-xl font-semibold">{t("我的档案", "Profile")}</h1>
        <span className="ml-auto flex flex-wrap items-center gap-x-4">
          <NoticeLink className={`min-h-10 text-sm sm:min-h-0 ${btn.text}`} />
          <OpenAll locale={locale} />
        </span>
      </div>
      {missing.length > 0 && (
        <p className={`mb-4 ${box.attention} print:hidden`}>{t(`还差：${missing.map((m) => m.zh).join("、")}。填完才开始推送。`, `Still needed: ${missing.map((m) => m.en).join(", ")}. The feed starts once they are done.`)} <Link href="/onboarding" className="underline">{t("去填写", "Fill them in")}</Link></p>
      )}
      {f1Open && (
        <p data-f1-work-notice className={`mb-4 ${box.attention} print:hidden`}>
          {t("你选的是「F-1 在读」，还差一题：你的 CPT 或 OPT 已经批下来了吗？没答之前，申请表上「现在能合法在美国工作吗」会留给你自己填。", "You are set as an F-1 student and one question is open: has your CPT or OPT been approved? Until you answer, the form question \"legally authorized to work\" is left for you to fill in.")}{" "}
          <a href="#f1-work" className="underline">{t("去回答", "Answer it")}</a>
        </p>
      )}
      <ProfileSections>
        <ProfileSection {...at("conditions")} title={t("求职条件", "What you look for")} summary={conditions} missing={lacks && t(`还差：${lacks}`, `Still needed: ${lacks}`)}>
          <Conditions locale={locale} profile={p} />
        </ProfileSection>
        <ProfileSection {...at("header")} title={t("简历抬头", "Resume header")} summary={[h.name, h.email].filter(Boolean).join(" · ")} missing={header}>
          <p className={about}>{t(
            "印在你下载的每一份简历的最上面，也用来填申请表。你在对话里让 AI 工具（Claude Code、Codex、Antigravity 等）帮你建档、写底稿简历时，它会读到你的整份档案（自愿回答的题除外），包括这里的姓名、邮箱、电话等，这部分受该工具自己的条款约束。",
            "Printed at the top of every resume you download and used to fill application forms. When you ask your AI tool (Claude Code, Codex, Antigravity and the like) in a chat to build your profile or base resume, it reads your whole profile except your voluntary answers, including the resume header here (name, email, phone and so on), under that tool's own terms. ")}{aiStart(t)}</p>
          <Header locale={locale} header={h} />
        </ProfileSection>
        <ProfileSection {...at("facts")} title={t("事实（你讲过的经历）", "Facts (the experience you described)")} summary={t(`${facts.length} 条`, facts.length === 1 ? "1 fact" : `${facts.length} facts`)}
          missing={facts.length ? "" : t("还没有", "None yet")}>
          <p className={about}>{t(`简历只能用这些事实，最多 ${MAX_FACTS} 条。改过或手动加的会标成「已确认」；改完后下一次生成的简历用新的。`, `Resumes may use only these, at most ${MAX_FACTS}. Facts you edit or add are marked confirmed; the next resume uses them.`)}</p>
          <Facts locale={locale} facts={facts} oldDates={facts.filter(oldDateIn).map((f) => f.id)} />
        </ProfileSection>
        <ProfileSection {...at("resume")} prints title={t("简历", "Resume")} summary={!base ? t("还没有", "None yet")
          : [t(`第 ${base.version} 版`, `Version ${base.version}`), made, base.content.mode === "agent" ? t("你的 AI 写的", "written by your AI") : t("按原句排的", "your facts as written"), base.stale && (check(base.content).length ? t("档案改过了，要更新", "your profile changed: update it") : t("档案改过了，这份还能用", "your profile changed, this one can still be used"))].filter(Boolean).join(" · ")}>
          <BaseResume locale={locale} base={base} profile={p} facts={facts} check={check} />
        </ProfileSection>
        <ProfileSection {...at("goal")} title={t("每天的目标", "Daily goal")} summary={t(`每天 ${quota.limit} 份`, `${quota.limit} a day`)}>
          <DailyGoal locale={locale} limit={quota.limit} />
        </ProfileSection>
        <ProfileSection {...at("apply-auth")} title={t("投递授权", "What you let us do")} summary={APPLY_AUTH[auth][locale]}>
          {/* the earlier name of this place: old links still land here */}
          <span id="apply-style" />
          <p className={about}>{t("你允许我们替你做到哪一步？随时能改，马上生效。只有你能在这里改，你的 AI 改不了。", "How far may we go for you? Change it any time; it takes effect at once. Only you can change it here, not your AI.")}</p>
          <ApplyAuthForm locale={locale} value={auth} chosen={applyAuthChosen(p.onboarding)} />
        </ProfileSection>
        {/* the summary says how many, never the answers themselves: they are nobody else's to read over the shoulder */}
        <ProfileSection {...at("form-answers")} title={t("申请表固定答案", "Standard form answers")} summary={t(`${answers} 题已设好`, `${answers} set`)}>
          <p className={about}>{t("很多申请表都会问这几题。在这里定一次，以后每张表都按它准备答案，并且每次都标黄，让你提交前核对。选项对不上时不会硬选，会留空给你。",
            "Many application forms ask these. Set them once: every form's answers are prepared from them and marked in yellow for you to check before you submit. When no option matches, the question is left blank for you.")}</p>
          <StandardAnswers locale={locale} legal={legal} visa={p.visa_status ?? null} f1Work={f1Work(p.onboarding)} needsSponsor={p.needs_sponsor ?? null} voluntary={voluntaryOf(p.onboarding)} />
        </ProfileSection>
        {/* the big-company jobs (outside data): on or off, the day's download; the block itself says the numbers */}
        <ProfileSection {...at("big-companies")} title={t("大公司岗位", "Big-company jobs")} summary={refresh.extra.choice === "on" ? t("开着", "On") : t("现在没开", "Off")}>
          <BigCompanies locale={locale} onboarded={!!p.onboarded_at} initial={refresh} />
        </ProfileSection>
        <ProfileSection {...at("ai")} title={t("定制材料用的 AI", "AI for tailoring")} summary={ai.tool?.name ?? ""} missing={ai.tool ? "" : t("没找到", "Not found")}>
          <AiTool locale={locale} tool={ai.tool} found={ai.found} />
        </ProfileSection>
        <ProfileSection {...at("billing")} title={t("AI 怎么付费", "How AI is paid for")} summary={state?.api.allowed ? t("允许用 API（另外收费）", "API allowed (costs extra)") : t("只用订阅", "Your plan only")}>
          <ApiBilling live={apiSwitchLive()} />
        </ProfileSection>
        <ProfileSection {...at("email-alerts")} title={t("邮件跟踪", "Email tracking")} summary={t("在「投递跟进」里设置", "Set up in Applications")}>
          {/* the earlier "tell me when it's built / no / later" choice stays saved (profiles.onboarding.email_alerts); it is not shown any more */}
          <p className="text-sm text-slate-600" data-email-tracking>
            {t("你可以让自己的 AI 工具读邮件，帮你发现测评、面试、拒信。怎么做见「投递跟进」页底部。", "Your own AI tool can read your email and spot tests, interviews and rejections. See the bottom of Applications for how.")}{" "}
            <Link href="/track#email" className={link}>{t("去看 →", "Show me →")}</Link>
          </p>
        </ProfileSection>
        <ProfileSection {...at("data")} title={t("数据", "Your data")} summary={t("只存在这台电脑上", "Only on this computer")}>
          <p className="text-sm text-slate-600">{t("所有内容只存在这台电脑上。想全部清空，停掉网页后删掉项目里的 web/.devdata/ 文件夹。", "Everything is kept on this computer only. To erase it all, stop the app and delete the web/.devdata/ folder in the project.")} <Link href="/privacy" className={link}>{t("数据说明", "Details")}</Link></p>
          <p className="mt-3 text-sm text-slate-600" data-ai-log-line>
            {profileLogLine(t, log)}{" "}
            <Link href="/ai-log" className={link}>{t("看 AI 记录 →", "See AI activity →")}</Link>
          </p>
        </ProfileSection>
      </ProfileSections>
    </div>
  );
}
