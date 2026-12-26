import { cookies } from "next/headers";
import Link from "next/link";
import { ensureProfile, requireUser } from "@/lib/auth";
import { baseKept, latestBase } from "@/lib/base";
import { sameStudies } from "@/lib/fact-groups";
import { factsOnFile, getProfile } from "@/lib/feed";
import { FUNCTION, lab, PLACES } from "@/lib/labels";
import { getT } from "@/lib/locale";
import { titled } from "@/lib/page-title";
import { phoneOnFile } from "@/lib/phone";
import { BASICS, MAX_FACTS, missingRequired } from "@/lib/required";
import { asCorrected, asKept, datesLacking, educationGaps, headerProblem, issuesNow, oldDateIn } from "@/lib/resume";
import { skillsIn } from "@/lib/vocab";
import type { Resume } from "@/lib/types";
import { box, link, page } from "@/components/ui";
import { f1WorkMissing } from "@/lib/work-auth";
import { aiStart } from "@/components/stage-text";
import { PROFILE_OPEN, readOpen } from "@/components/open-sections";
import { OpenAll, Section, SectionList, Sections } from "@/components/Sections";
import { BaseResume } from "./BaseResume";
import { MovedHash } from "./MovedHash";
import { SetupReminder } from "@/components/SetupReminder";
import { leftFor } from "@/lib/setup-server";
import { Conditions, Facts, Header } from "./ProfileForms";

// "我的档案": what resumes are made from. What the user looks for, the resume header, every fact (see, edit, delete, add) and
// the base resume. Each section shows in one line what is in it; one that lacks something required starts open. Everything
// else (what the user allows, form answers, the AI, email, big-company jobs, data) is under "设置" (/settings); old addresses go there (MovedHash).
export const generateMetadata = () => titled("我的档案", "Profile");
export default async function Profile() {
  const user = await requireUser();
  await ensureProfile(user.id);
  const { locale, t } = await getT();
  const [p0, onFile, base, jar, setup] = await Promise.all([getProfile(user.id), factsOnFile(user.id), latestBase(user.id), cookies(), leftFor(user.id)]);
  const p = p0!, facts = asCorrected(onFile);
  const check = (resume: Resume) => (base ? issuesNow({ ...baseKept(base), resume }, onFile, p, { skillsIn }) : []);
  const open = readOpen(jar.get(PROFILE_OPEN)?.value);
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
  // a phone saved before the check (lib/phone.ts): said at the title, put right with one click in the section
  const oldPhone = phoneOnFile(h.phone).state !== "ok";
  const header = !missing.some((m) => m.key === "resume_header") ? (oldPhone ? t("电话号码的写法要改", "The phone number needs a correction") : "")
    : noHeader === "email" ? t("还差邮箱", "Email still needed")
    : (h.email ?? "").trim() ? t("还差英文姓名", "Name in English letters still needed") : t("还差英文姓名和邮箱", "Name in English letters and email still needed");
  // degrees and jobs without a date, and degrees that seem to be told twice (lib/fact-groups.ts): the user says, nothing is filled in for them
  const undated = datesLacking(facts, p), twice = sameStudies(facts).length;
  const jobs = undated.filter((x) => x.fact.kind === "experience").length;
  const incomplete = (n: number) => (n ? t(`${n} 段学历的时间没写全`, `${n} ${n === 1 ? "degree has" : "degrees have"} incomplete dates`) : "");
  const noDates = [incomplete(undated.length - jobs), jobs ? t(`${jobs} 段经历的时间没写全`, `${jobs} ${jobs === 1 ? "job has" : "jobs have"} incomplete dates`) : ""].filter(Boolean).join(" · ");
  // of the base resume as it is shown: said at the section's title; inside it, right above the resume (BaseResume)
  const onResume = base ? incomplete(new Set(educationGaps(asKept(base.content, facts, p), facts).map((g) => g.school)).size) : "";
  const count = t(`${facts.length} 条`, facts.length === 1 ? "1 fact" : `${facts.length} facts`);
  const factsLack = !facts.length ? t("还没有", "None yet") : noDates || twice ? [count, noDates, twice ? t("有重复的学历", "a degree is there twice") : ""].filter(Boolean).join(" · ") : "";
  const made = base && new Date(base.content.made_at).toLocaleDateString("en-CA", { timeZone: p.timezone ?? "America/New_York" });
  const about = "mb-3 max-w-3xl text-sm text-slate-600";
  return (
    <div className={page.work}>
      <MovedHash />
      <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1 print:hidden">
        <h1 className="text-xl font-semibold">{t("我的档案", "Profile")}</h1>
        <span className="ml-auto"><OpenAll locale={locale} cookie={PROFILE_OPEN} /></span>
      </div>
      <p className="mb-4 max-w-3xl text-sm text-slate-600 print:hidden">{t("这里是写简历要用的东西：你找什么样的工作、简历抬头、你讲过的经历，和用它们排出来的底稿简历。",
        "What your resumes are made from: what you look for, the resume header, the experience you described, and the base resume built from them.")}</p>
      {/* what setting up left open (lib/setup.ts), with links; the F-1 question has its own notice below */}
      <SetupReminder locale={locale} where="profile" hushed={setup.hushed} items={setup.left.filter((i) => i.key !== "f1_work")} />
      {f1Open && (
        <p data-f1-work-notice className={`mb-4 ${box.attention} print:hidden`}>
          {t("你选的是「F-1 在读」，还差一题：你的 CPT 或 OPT 已经批下来了吗？没答之前，申请表上「现在能合法在美国工作吗」会留给你自己填。在这里选，或者直接告诉你的 AI 都行。", "You are set as an F-1 student and one question is open: has your CPT or OPT been approved? Until you answer, the form question \"legally authorized to work\" is left for you to fill in. Choose it here, or just tell your AI.")}{" "}
          {/* the question is part of "What you look for", on this page */}
          <a href="#f1-work" className="underline">{t("去回答", "Answer it")}</a>
        </p>
      )}
      <Sections cookie={PROFILE_OPEN}>
        <SectionList>
          <Section {...at("conditions")} title={t("求职条件", "What you look for")} summary={conditions} missing={lacks && t(`还差：${lacks}`, `Still needed: ${lacks}`)}>
            <p className={about}>{t("岗位库默认只放符合这些条件的岗位。改完按下面的【保存】，马上生效；不按保存就离开，改动不会留下。", "The job library shows only jobs that fit these by default. Press \"Save\" below when you change them and the library uses them at once; leave without saving and the changes are not kept.")}</p>
            <Conditions locale={locale} profile={p} />
          </Section>
          <Section {...at("header")} title={t("简历抬头", "Resume header")} summary={[h.name, h.email].filter(Boolean).join(" · ")} missing={header}>
            <p className={about}>{t(
              "印在你下载的每一份简历的最上面，也用来填申请表。你在对话里让 AI 工具（Claude Code、Codex、Antigravity 等）帮你建档、写底稿简历时，它会读到你的整份档案（存好的自愿题答案除外），包括这里的姓名、邮箱、电话等，这部分受该工具自己的条款约束。",
              "Printed at the top of every resume you download and used to fill application forms. When you ask your AI tool (Claude Code, Codex, Antigravity and the like) in a chat to build your profile or base resume, it reads your whole profile except the voluntary answers on file, including the resume header here (name, email, phone and so on), under that tool's own terms. ")}{aiStart(t)}</p>
            <Header locale={locale} header={h} />
          </Section>
          <Section {...at("facts")} title={t("事实（你讲过的经历）", "Facts (the experience you described)")} summary={count}
            missing={factsLack}>
            <p className={about}>{t(`简历只能用这些事实，最多 ${MAX_FACTS} 条。改过或手动加的会标成「已确认」；改完后下一次生成的简历用新的。`, `Resumes may use only these, at most ${MAX_FACTS}. Facts you edit or add are marked confirmed; the next resume uses them.`)}</p>
            {/* how resumes are written is not kept here: it is in Settings (docs/specs/写法要求_设计.md section 4) */}
            <p data-writing-link className={`-mt-1 ${about}`}><Link href="/settings#resume-style" className={link}>{t("想让简历怎么写（详略、先后、哪段多写），去设置 › 简历写法 →", "To shape how resumes are written (detail, order, what gets more room), go to Settings › How resumes are written →")}</Link></p>
            <Facts locale={locale} facts={facts} oldDates={facts.filter(oldDateIn).map((f) => f.id)} lacking={Object.fromEntries(undated.map((x) => [x.fact.id, x.missing]))} />
          </Section>
          <Section {...at("resume")} prints title={t("简历", "Resume")} missing={base && onResume ? `${t(`第 ${base.version} 版`, `Version ${base.version}`)} · ${onResume}` : ""} summary={!base ? t("还没有", "None yet")
            : [t(`第 ${base.version} 版`, `Version ${base.version}`), made, base.content.mode === "agent" ? t("你的 AI 写的", "written by your AI") : t("按原句排的", "your facts as written"), base.stale && (check(base.content).length ? t("档案改过了，要更新", "your profile changed: update it") : t("档案改过了，这份还能用", "your profile changed, this one can still be used"))].filter(Boolean).join(" · ")}>
            <BaseResume locale={locale} base={base} profile={p} facts={facts} check={check} />
          </Section>
        </SectionList>
      </Sections>
      {/* where the rest is (DEC-017): said as where it is, not as a move, since a new user never saw the old layout */}
      <p data-moved-note className={`mt-6 ${box.neutral} print:hidden`}>
        {t("投递授权、申请表固定答案、定制用的 AI、邮件跟踪和大公司岗位在「设置」里。", "Apply permissions, standard form answers, the AI for tailoring, email tracking and big-company jobs are in Settings.")}{" "}
        <Link href="/settings" className={link}>{t("去设置 →", "Go to Settings →")}</Link>
      </p>
    </div>
  );
}
