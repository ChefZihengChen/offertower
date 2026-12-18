import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { ensureProfile, requireUser } from "@/lib/auth";
import { getProfile } from "@/lib/feed";
import { APPLY_AUTH } from "@/lib/labels";
import { getT } from "@/lib/locale";
import { applyAuth, applyAuthChosen } from "@/lib/apply-auth";
import { f1Work } from "@/lib/work-auth";
import { legalFillOf } from "@/app/apply/form-pack";
import { VOLUNTARY_KEYS, voluntaryOf } from "@/lib/voluntary";
import { guard } from "@/lib/guard";
import { aiTools } from "@/lib/tailor-run";
import { ApplyAuthForm } from "@/components/ApplyAuthChoice";
import { ApiBilling } from "@/components/ApiBilling";
import { NoticeLink } from "@/components/FirstUseNotice";
import { apiSwitchLive } from "@/components/guard-flags";
import { profileLogLine } from "@/components/guard-text";
import { SETTINGS_OPEN, readOpen } from "@/components/open-sections";
import { OpenAll, Section, SectionGroup, Sections } from "@/components/Sections";
import { btn, link, page } from "@/components/ui";
import { AiTool } from "./AiTool";
import { BigCompanies, bigCompaniesSummary } from "./BigCompanies";
import { Language } from "./Language";
import { MailSync, mailSummary } from "./MailSync";
import { StandardAnswers } from "./StandardAnswers";

export const metadata: Metadata = { title: "Settings" };

/** Things AI did in the last 7 days, and how many of them were a blocked attempt to send personal information out. */
async function weekOfLog() {
  let n = 1, blocked = 0, total = 0;
  for (; n <= 20; n++) {
    const r = await guard.listRuns({ days: 7, page: n });
    total = r.total;
    blocked += r.items.filter((i) => i.result === "blocked").length;
    if (n * r.pageSize >= r.total) break;
  }
  return { total, blocked };
}

// "设置": every choice that is not about what the resume says (DEC-017), in three groups, with the same folding sections as
// "我的档案" (components/Sections.tsx; its own cookie). Each section keeps its own explanation: who may change what is said
// there, item by item (what the user allows is theirs alone; the language their AI may change too).
export default async function Settings() {
  const user = await requireUser();
  await ensureProfile(user.id);
  const { locale, t } = await getT();
  const [p0, jar, ai, log, state] = await Promise.all([getProfile(user.id), cookies(), aiTools(user.id), weekOfLog().catch(() => null), guard.status().catch(() => null)]);
  const p = p0!;
  const open = readOpen(jar.get(SETTINGS_OPEN)?.value);
  const at = (id: string) => ({ id, open: open.includes(id), heading: "h3" as const });
  const auth = applyAuth(p.onboarding), legal = legalFillOf(p);
  const answers = VOLUNTARY_KEYS.length + [legal.authorized, legal.sponsor].filter(Boolean).length;
  // the two questions every form asks that the user has not answered yet (a blank left on purpose, because the status
  // means the user answers it on the form, is an answer): said in amber, and the section starts open
  const sep = t("、", ", ");
  const unanswered = [
    !p.visa_status && t("你现在的身份", "your current status"),
    p.visa_status === "f1_student" && !f1Work(p.onboarding) && t("CPT 或 OPT 批没批", "whether your CPT or OPT is approved"),
    p.needs_sponsor == null && t("要不要公司担保", "whether you need sponsorship"),
  ].filter(Boolean).join(sep);
  const read = !!p.onboarding?.notice_read_at;
  const about = "mb-3 max-w-3xl text-sm text-slate-600";
  return (
    <div className={page.work}>
      <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1">
        <h1 className="text-xl font-semibold">{t("设置", "Settings")}</h1>
        <span className="ml-auto"><OpenAll locale={locale} cookie={SETTINGS_OPEN} /></span>
      </div>
      <p className="mb-5 max-w-3xl text-sm text-slate-600">{t("和简历内容无关的选项都在这里。这一页没有【保存】按钮：每一项选好就存下，马上生效。", "Everything that isn't about your resume's content. There is no Save button on this page: each choice is kept as soon as you make it.")}</p>
      <Sections cookie={SETTINGS_OPEN}>
        <SectionGroup title={t("投递", "Applying")}>
          <Section {...at("apply-auth")} title={t("投递授权", "What you let it do")} summary={APPLY_AUTH[auth][locale]}>
            {/* the earlier name of this place: old links still land here */}
            <span id="apply-style" />
            <p className={about}>{t("你允许 AI 和插件替你做到哪一步？随时能改，马上生效。只有你能在这里改，你的 AI 改不了。", "How far may your AI and the extension go for you? Change it any time; it takes effect at once. Only you can change it here, not your AI.")}</p>
            <ApplyAuthForm locale={locale} value={auth} chosen={applyAuthChosen(p.onboarding)} />
          </Section>
          {/* the summary says how many, never the answers themselves: they are nobody else's to read over the shoulder */}
          <Section {...at("form-answers")} title={t("申请表固定答案", "Standard form answers")} summary={t(`${answers} 题已设好`, `${answers} set`)}
            missing={unanswered && t(`还差：${unanswered}`, `Still needed: ${unanswered}`)}>
            <p className={about}>{t("很多申请表都会问这几题。在这里定一次，以后每张表都按它准备答案，并且每次都标黄，让你提交前核对。选项对不上时不会硬选，会留空给你。",
              "Many application forms ask these. Set them once: every form's answers are prepared from them and marked in yellow for you to check before you submit. When no option matches, the question is left blank for you.")}</p>
            <StandardAnswers locale={locale} legal={legal} visa={p.visa_status ?? null} f1Work={f1Work(p.onboarding)} needsSponsor={p.needs_sponsor ?? null} voluntary={voluntaryOf(p.onboarding)} />
          </Section>
        </SectionGroup>
        <SectionGroup title={t("AI 和岗位更新", "AI and job updates")}>
          <Section {...at("ai")} title={t("定制材料用的 AI", "AI for tailoring")} summary={ai.tool?.name ?? ""} missing={ai.tool ? "" : t("没找到", "Not found")}>
            <AiTool locale={locale} tool={ai.tool} found={ai.found} />
          </Section>
          <Section {...at("billing")} title={t("AI 怎么付费", "How AI is paid for")} summary={state?.api.allowed ? t("允许用 API（另外收费）", "API allowed (costs extra)") : t("只用订阅", "Your plan only")}>
            <ApiBilling live={apiSwitchLive()} />
          </Section>
          {/* a stand-in until the big-company line is merged: one file to replace (BigCompanies.tsx) */}
          <Section {...at("big-companies")} title={t("大公司岗位", "Big-company jobs")} summary={bigCompaniesSummary(t)}>
            <BigCompanies t={t} />
          </Section>
          {/* a stand-in until the email line is merged: one file to replace (MailSync.tsx) */}
          <Section {...at("email-alerts")} title={t("邮件跟踪", "Email tracking")} summary={mailSummary(t)}>
            <MailSync t={t} />
          </Section>
        </SectionGroup>
        <SectionGroup title={t("其他", "Other")}>
          <Section {...at("language")} title={t("语言", "Language")} summary={locale === "zh" ? "中文" : "English"}>
            <Language locale={locale} />
          </Section>
          <Section {...at("notice")} title={t("第一次用的说明", "First-use notes")} summary={read ? t("看过了", "Read") : t("还没看", "Not read yet")}>
            <p className={about}>{t("第一次打开网页时弹出的那几条说明：网页做什么、你的 AI 做什么、数据放在哪。", "The notes shown the first time the app opened: what the page does, what your AI does, and where your data is kept.")}</p>
            <NoticeLink label={t("再看一遍", "Read them again")} className={btn.secondarySm} />
          </Section>
          <Section {...at("data")} title={t("你的数据", "Your data")} summary={t("只存在这台电脑上", "Only on this computer")}>
            <p className="text-sm text-slate-600">{t("所有内容只存在这台电脑上。想全部清空，先停掉网页，再删掉项目里存数据的文件夹（数据说明页写了是哪个）。", "Everything is kept on this computer only. To erase it all, stop the app, then delete the folder that holds the data (the data page says which).")}{" "}
              <Link href="/privacy" className={link}>{t("数据说明", "Data details")}</Link></p>
            <p className="mt-3 text-sm text-slate-600" data-ai-log-line>
              {profileLogLine(t, log)}{" "}
              <Link href="/ai-log" className={link}>{t("看 AI 记录 →", "See AI activity →")}</Link>
            </p>
          </Section>
        </SectionGroup>
      </Sections>
    </div>
  );
}
