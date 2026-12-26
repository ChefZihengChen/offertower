import { cookies } from "next/headers";
import Link from "next/link";
import { ensureProfile, requireUser } from "@/lib/auth";
import { getProfile, LOCAL_ZONE } from "@/lib/feed";
import { APPLY_AUTH, PLACES } from "@/lib/labels";
import { getT } from "@/lib/locale";
import { titled } from "@/lib/page-title";
import { refreshView } from "@/lib/refresh";
import { applyAuth, applyAuthChosen } from "@/lib/apply-auth";
import { f1Work } from "@/lib/work-auth";
import { legalFillOf } from "@/app/apply/form-pack";
import { voluntaryOf } from "@/lib/voluntary";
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
import { NEVER, NEVER_NOTE } from "@/lib/answers";
import { answers as savedAnswers } from "@/lib/answers-server";
import { AiTool } from "./AiTool";
import { AnswersList } from "./AnswersList";
import { BigCompanies } from "./BigCompanies";
import { BigSummary } from "./big-summary";
import { Language } from "./Language";
import { MailSync } from "./MailSync";
import { mailLine } from "./mail-summary";
import { StandardAnswers } from "./StandardAnswers";
import { LOCKED_INTRO, LOCKED_TITLE, lockedFor, MAX_TEXT } from "@/lib/writing";
import { writing } from "@/lib/writing-server";
import { WritingList } from "./WritingList";
import { ResumeGpa } from "./ResumeGpa";
import { gpaShown } from "@/lib/resume";
import { WritingSummary } from "./writing-summary";
import { SetupReminder } from "@/components/SetupReminder";
import { voluntaryAnswered } from "@/lib/setup";
import { leftFor } from "@/lib/setup-server";

export const generateMetadata = () => titled("设置", "Settings");

/** The moment the page is drawn: the writing lists say "今天 14:05" from it, the same on the server and in the browser. */
const readNow = async () => Date.now();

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
  const [p0, jar, ai, log, state, refresh, setup] = await Promise.all([getProfile(user.id), cookies(), aiTools(user.id), weekOfLog().catch(() => null), guard.status().catch(() => null), refreshView(), leftFor(user.id)]);
  const p = p0!;
  const mailNow = await mailLine(t);
  const open = readOpen(jar.get(SETTINGS_OPEN)?.value);
  const at = (id: string) => ({ id, open: open.includes(id), heading: "h3" as const });
  const auth = applyAuth(p.onboarding), legal = legalFillOf(p);
  // only what the user chose counts as set: a voluntary question they never chose is still filled "decline to answer" on forms, but it is not one of theirs yet
  // (the reminder above lists it as still to answer, lib/setup.ts)
  const answers = voluntaryAnswered(p.onboarding).length + [legal.authorized, legal.sponsor].filter(Boolean).length;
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
  // how resumes and written answers are written (WritingList.tsx); the summary beside each title follows the list (writing-summary.tsx)
  const [wResume, wAnswers] = await Promise.all([writing.list(user.id, "resume", LOCAL_ZONE), writing.list(user.id, "answers", LOCAL_ZONE)]);
  const wNow = (l: typeof wResume) => ({ count: l.count, changed: l.changed, aiToday: l.ai_today.added + l.ai_today.changed + l.ai_today.removed > 0 });
  const wAt = await readNow();
  // the user's saved answers to the common form questions (AnswersList.tsx); the preferred work location is the profile's target places, not stored twice
  const saved = await savedAnswers.list(user.id, LOCAL_ZONE);
  const placesText = (p.target_places ?? []).includes("anywhere") ? "" : (p.target_places ?? []).map((x) => PLACES[x]?.[locale] ?? "").filter(Boolean).join(locale === "zh" ? "、" : "; ");
  return (
    <div className={page.work}>
      <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1">
        <h1 className="text-xl font-semibold">{t("设置", "Settings")}</h1>
        <span className="ml-auto"><OpenAll locale={locale} cookie={SETTINGS_OPEN} /></span>
      </div>
      <p className="mb-5 max-w-3xl text-sm text-slate-600">{t("材料怎么写、怎么投、用哪个 AI，都在这里；你的经历和联系方式在「我的档案」。这一页没有【保存】按钮：每一项选好就存下，马上生效。打开 API 付费、关掉大公司岗位这类会花钱或会移除岗位的，会先请你确认一次。", "How your materials are written, how you apply, which AI does it. Your experience and contact details are in Profile. There is no Save button on this page: each choice is kept as soon as you make it. The ones that cost money or remove jobs (paying for the API, turning off big-company jobs) ask you to confirm first.")}</p>
      {/* what setting up left open here (lib/setup.ts), with links */}
      <SetupReminder locale={locale} where="settings" hushed={setup.hushed} items={setup.left} />
      <Sections cookie={SETTINGS_OPEN}>
        <SectionGroup id="group-applying" title={t("投递", "Applying")}>
          <Section {...at("apply-auth")} title={t("投递授权", "What you let it do")} summary={APPLY_AUTH[auth][locale]}>
            {/* the earlier name of this place: old links still land here */}
            <span id="apply-style" />
            <p className={about}>{t("你允许 AI 和插件替你做到哪一步？随时能改，马上生效。也可以跟你的 AI 说；要它多做一步时，电脑会弹小窗，你本人点「允许」才算。", "How far may your AI and the extension go for you? Change it any time; it takes effect at once. You can also tell your AI; for it to do more than now, a window opens on your computer and only your own click on Allow counts.")}</p>
            <ApplyAuthForm locale={locale} value={auth} chosen={applyAuthChosen(p.onboarding)} />
          </Section>
          {/* the summary says how many, never the answers themselves: they are nobody else's to read over the shoulder */}
          <Section {...at("form-answers")} title={t("申请表固定答案", "Standard form answers")} summary={t(`工作许可、担保、自愿题 · ${answers} 题已设好`, `Work permit, sponsorship, voluntary … · ${answers} set`)}
            missing={unanswered && t(`还差：${unanswered}`, `Still needed: ${unanswered}`)}>
            <p className={about}>{t("很多申请表都会问这几题。在这里定一次，以后每张表都按它准备答案，并且每次都标黄，让你提交前核对。选项对不上时不会硬选，会留空给你。",
              "Many application forms ask these. Set them once: every form's answers are prepared from them and marked in yellow for you to check before you submit. When no option matches, the question is left blank for you.")}</p>
            <StandardAnswers locale={locale} legal={legal} visa={p.visa_status ?? null} f1Work={f1Work(p.onboarding)} needsSponsor={p.needs_sponsor ?? null} voluntary={voluntaryOf(p.onboarding)} chosen={voluntaryAnswered(p.onboarding)} />
          </Section>
          {/* the common questions every form asks again (expected salary, earliest start, relocating ...): saved once, used on every form; the summary says how many */}
          <Section {...at("your-answers")} title={t("你的答案", "Your answers")} summary={`${t("薪资、到岗、搬家等", "Salary, start date, relocating …")} · ${saved.count ? t(`${saved.count} 题已设`, `${saved.count} set`) : t("都照默认做法", "All on the default way")}`}
            missing={saved.items.some((i) => i.expired) ? t("有答案过期了，要再确认", "An answer has expired: confirm it again") : ""}>
            <p className={about}>{t("申请表上反复出现的题（期望薪资、最早到岗、愿不愿意搬家……），在这里答一次，以后每张表都照它填，已经做好的材料也跟着变；填上的每一题都标黄，请你提交前核对。不用每题都设。",
              "Questions forms keep asking (expected salary, earliest start, willing to relocate ...): answer one here once and every form is filled from it, materials already made included. Each one filled in is marked in yellow for you to check before you submit. You do not have to set them all.")}</p>
            <p className={about}>{t("也可以直接跟你的 AI 说，比如「申请表上搬家都填愿意」，它会照你的原话存进来，这里看得到、改得了。", "You can also tell your AI, for example \"Always say I'm willing to relocate\": it saves it from your own words, and you can see and change it here.")}</p>
            <AnswersList locale={locale} initial={saved} places={placesText} never={NEVER} neverNote={NEVER_NOTE} />
          </Section>
        </SectionGroup>
        <SectionGroup id="writing" title={t("写法", "Writing")}>
          <Section {...at("resume-style")} title={t("简历写法", "How resumes are written")} summary={<WritingSummary locale={locale} area="resume" initial={wNow(wResume)} />}>
            <span id="resume-gpa" />
            <ResumeGpa locale={locale} initial={gpaShown(p)} />
            <WritingList locale={locale} area="resume" initial={wResume} locked={lockedFor("resume")} lockedTitle={LOCKED_TITLE} lockedIntro={LOCKED_INTRO} maxText={MAX_TEXT} tz={LOCAL_ZONE} now={wAt} />
          </Section>
          <Section {...at("answer-style")} title={t("简答题写法", "How answers are written")} summary={<WritingSummary locale={locale} area="answers" initial={wNow(wAnswers)} />}>
            <WritingList locale={locale} area="answers" initial={wAnswers} locked={lockedFor("answers")} lockedTitle={LOCKED_TITLE} lockedIntro={LOCKED_INTRO} maxText={MAX_TEXT} tz={LOCAL_ZONE} now={wAt} />
          </Section>
        </SectionGroup>
        <SectionGroup id="group-ai" title={t("AI 和岗位更新", "AI and job updates")}>
          <Section {...at("ai")} title={t("定制材料用的 AI", "AI for tailoring")} summary={ai.tool?.name ?? ""} missing={ai.tool ? "" : t("没找到", "Not found")}>
            <AiTool locale={locale} tool={ai.tool} found={ai.found} />
          </Section>
          <Section {...at("billing")} title={t("AI 怎么付费", "How AI is paid for")} summary={state?.api.allowed ? t("允许用 API（另外收费）", "API allowed (costs extra)") : t("只用订阅", "Your plan only")}>
            <ApiBilling live={apiSwitchLive()} />
          </Section>
          {/* the summary follows the section's own answers at once (big-summary.tsx) */}
          <Section {...at("big-companies")} title={t("大公司岗位", "Big-company jobs")} summary={<BigSummary locale={locale} initial={{ on: refresh.extra.choice === "on", n: refresh.extra.counts.in_library }} />}>
            <BigCompanies locale={locale} onboarded={!!p.onboarded_at} initial={refresh} />
          </Section>
          {/* email sync (MailSync.tsx: the background switch, the last sync, "Sync email", disconnect); the line beside the title
              comes from the server (mail-summary.ts): not connected is said in amber and opens the section */}
          <Section {...at("email-alerts")} title={t("邮件跟踪", "Email tracking")} summary={mailNow.summary} missing={mailNow.missing}>
            <p className={about} data-email-tracking>{t("同步时，你的 AI 去 Gmail 看投过的岗位有没有回音，测评、面试、拒信自动记好。可以随时手动同步，也可以打开后台定时看。",
              "When you sync, your AI looks in Gmail for replies about jobs you applied to and records tests, interviews and rejections. Sync by hand any time, or turn on the background check.")}</p>
            <MailSync locale={locale} />
          </Section>
        </SectionGroup>
        <SectionGroup id="group-other" title={t("其他", "Other")}>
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
