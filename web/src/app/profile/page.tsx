import Link from "next/link";
import { ensureProfile, requireUser } from "@/lib/auth";
import { getFacts, getProfile } from "@/lib/feed";
import { getT } from "@/lib/locale";
import { MAX_FACTS, missingRequired } from "@/lib/required";
import { Conditions, Facts, Header } from "./ProfileForms";

// "我的档案": what the user looks for, the resume header, every fact (see, edit, delete, add).
export default async function Profile() {
  const user = await requireUser();
  await ensureProfile(user.id);
  const { locale, t } = await getT();
  const [p, facts] = await Promise.all([getProfile(user.id), getFacts(user.id)]);
  const missing = missingRequired(p!);
  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-5">
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-xl font-semibold">{t("我的档案", "My profile")}</h1>
        <Link href="/resume" className="ml-auto text-sm underline">{t("看底稿简历", "Base resume")}</Link>
      </div>
      {missing.length > 0 && (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{t(`还差：${missing.map((m) => m.zh).join("、")}。填完才开始推送。`, `Still needed: ${missing.map((m) => m.en).join(", ")}. The feed starts once they are done.`)} <Link href="/onboarding" className="underline">{t("去填写", "Fill them in")}</Link></p>
      )}
      <section>
        <h2 className="mb-3 font-semibold">{t("求职条件", "What you look for")}</h2>
        <Conditions locale={locale} profile={p!} />
      </section>
      <section id="header">
        <h2 className="mb-1 font-semibold">{t("简历抬头", "Resume header")}</h2>
        <p className="mb-3 text-sm text-slate-500">{t(
          "印在你下载的每一份简历的最上面，也用来填申请表。为岗位改写简历时，姓名、邮箱、电话和 LinkedIn 不会发给 AI；所在城市会发给 AI，用来回答申请表里关于地点的问题。你自己上传或粘贴的旧简历会原样交给 AI 读取，包括上面的姓名和联系方式。",
          "Printed at the top of every resume you download and used to fill application forms. When a resume is tailored to a job, your name, email, phone and LinkedIn are not sent to the AI; your city is, so that it can answer location questions on application forms. A resume you upload or paste yourself is read by the AI as it is, including the name and contact details on it.")}</p>
        <Header locale={locale} header={p!.resume_header ?? {}} />
      </section>
      <section id="facts">
        <h2 className="mb-1 font-semibold">{t(`事实（${facts.length} 条，最多 ${MAX_FACTS} 条）`, `Facts (${facts.length} of at most ${MAX_FACTS})`)}</h2>
        <p className="mb-3 text-sm text-slate-500">{t("简历只能用这些事实。改过或手动加的会标成「已确认」；改完后下一次生成的简历用新的。", "Resumes may use only these. Facts you edit or add are marked confirmed; the next resume uses them.")}</p>
        <Facts locale={locale} facts={facts} />
      </section>
      <section className="border-t border-slate-200 pt-6">
        <h2 className="mb-1 font-semibold">{t("数据", "Your data")}</h2>
        <p className="mb-3 text-sm text-slate-500">{t("所有内容只存在这台电脑上。想全部清空，停掉网页后删掉项目里的 web/.devdata/ 文件夹。", "Everything is kept on this computer only. To erase it all, stop the app and delete the web/.devdata/ folder in the project.")} <Link href="/privacy" className="underline">{t("数据说明", "Details")}</Link></p>
      </section>
    </div>
  );
}
