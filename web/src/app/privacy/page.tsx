import { getT } from "@/lib/locale";

// What happens to the user's data in the local app. Keep it in step with the code: src/lib/db.ts (where data is
// kept), src/lib/agent.ts (what the user's own AI reads and hands back).
export const metadata = { title: "Your data" };

function S({ h, children }: { h: string; children: React.ReactNode }) {
  return (
    <section className="mt-6"><h2 className="font-semibold">{h}</h2><div className="mt-2 space-y-2 text-sm leading-6 text-slate-700">{children}</div></section>
  );
}

export default async function Privacy() {
  const { t } = await getT();
  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="text-xl font-semibold">{t("你的数据只在本机", "Your data stays on this computer")}</h1>

      <S h={t("存在哪里", "Where it is kept")}>
        <p>{t("你建档时说的经历、技能、签证情况，简历页眉，对岗位的选择，生成的简历和申请表答案，都存在这台电脑上的本地数据库里（项目文件夹下的 web/.devdata/）。没有账号、没有服务器、没有人能从别的电脑看到它。网页只在本机地址 127.0.0.1 上打开。",
          "What you tell the app while setting up (experience, skills, visa status), your resume header, your choices on jobs, and the resumes and form answers it makes are kept in a local database on this computer (web/.devdata/ in the project folder). There is no account and no server; nobody can see it from another computer. The site only opens on this computer's own address, 127.0.0.1.")}</p>
        <p>{t("想全部清空，停掉网页后删掉 web/.devdata/ 文件夹即可。", "To erase everything, stop the app and delete the web/.devdata/ folder.")}</p>
      </S>

      <S h={t("什么时候会发到外面", "When something leaves this computer")}>
        <p>{t("网页本身不往外发你的资料。用到 AI 的事（读旧简历、整理经历、写底稿和定制简历、写申请表答案）都交给你自己的 AI：",
          "The app itself sends none of your data out. Work that needs AI (reading an old resume, recording your experience, writing the base and tailored resumes, writing form answers) is handed to your own AI:")}</p>
        <p>{t("交给你自己的 AI（Claude Code、Codex 或 Antigravity，用你已有的订阅）：它在你电脑上通过 node oj.mjs 读你的档案和岗位原文，这些内容会按那个工具自己的条款发给它的 AI 服务。网页只收它交回来、并且按你的事实检查通过的结果。",
          "Your own AI (Claude Code, Codex or Antigravity, on the plan you already have): it reads your profile and the job posting on this computer through node oj.mjs, and that content goes to its AI service under that tool's own terms. The app only keeps what it hands back and what passes the check against your facts.")}</p>
      </S>

      <S h={t("岗位从哪里来", "Where jobs come from")}>
        <p>{t("大部分岗位由你的电脑直接从公司的公开招聘页读取。打开「大公司岗位」后，还会从 Stapply 下载公开的岗位数据，以后每次更新再下载新的部分。下载时不带你的任何资料，筛选在你的电脑上做。不想要，可以在「我的档案」里关掉。",
          "Your computer reads most jobs straight from companies' public job pages. If you turn on big-company jobs, it also downloads public job data from Stapply, and the new parts at each update. None of your information is sent, and the filtering happens on your computer. You can turn this off in your profile.")}</p>
        <p>{t("Stapply 用模拟浏览器的工具收集 Workday、Meta 和 Tesla 的岗位。我们自己的程序不这样做：它只下载 Stapply 已经公开的文件，自己读招聘页时遇到机器人验证就跳过。",
          "Stapply uses browser-simulating tools to collect jobs from Workday, Meta and Tesla. Our own program does not: it only downloads the files Stapply already published, and when it meets a bot check on a job page it skips that page.")}</p>
      </S>

      <S h={t("担保数据", "Sponsorship data")}>
        <p>{t("岗位上的 H-1B 担保记录来自 USCIS 和美国劳工部的公开数据，只代表公司过去的申报情况，不代表某个岗位一定担保。本项目不提供移民法律建议。",
          "The H-1B sponsorship records on jobs come from public USCIS and US Department of Labor data. They show past filings only and do not promise that a job sponsors. This project does not give immigration legal advice.")}</p>
      </S>
    </div>
  );
}
