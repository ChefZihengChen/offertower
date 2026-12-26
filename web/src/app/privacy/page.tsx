import Link from "next/link";
import { aiStart } from "@/components/stage-text";
import { getT } from "@/lib/locale";
import { titled } from "@/lib/page-title";

// What happens to the user's data in the local app. Keep it in step with the code: src/lib/db.ts (where data is
// kept), src/lib/agent.ts (what the user's own AI reads and hands back), src/lib/mail-auto-core.ts and mail-runner/ (email).
export const generateMetadata = () => titled("数据说明", "Your data");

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
        <p>{t("建档时在网页上交的旧简历，存在项目文件夹下的 .oj/ 里（old-resume 开头的文件），给你自己的 AI 读，不上传到别处。", "The old resume you hand in on the onboarding page is kept in .oj/ in the project folder (the files named old-resume), for your own AI to read; it is uploaded nowhere.")}</p>
        <p>{t("想全部清空：接过邮箱的，先在「设置」里点「断开邮箱」；再停掉网页，删掉 web/.devdata/ 和 .oj/ 两个文件夹即可。", "To erase everything: if you connected email, first press \"Disconnect email\" in Settings; then stop the app and delete the web/.devdata/ and .oj/ folders.")}</p>
      </S>

      <S h={t("什么时候会发到外面", "When something leaves this computer")}>
        <p>{t("网页本身不往外发你的资料。用到 AI 的事（读旧简历、整理经历、写底稿和定制简历、写申请表答案）都交给你自己的 AI：",
          "The app itself sends none of your data out. Work that needs AI (reading an old resume, recording your experience, writing the base and tailored resumes, writing form answers) is handed to your own AI:")}</p>
        <p>{t("交给你自己的 AI（Claude Code、Codex 或 Antigravity，用你已有的订阅）：它在你电脑上通过 node oj.mjs 读你的档案和岗位原文，这些内容会按那个工具自己的条款发给它的 AI 服务。网页只收它交回来、并且按你的事实检查通过的结果。",
          "Your own AI (Claude Code, Codex or Antigravity, on the plan you already have): it reads your profile and the job posting on this computer through node oj.mjs, and that content goes to its AI service under that tool's own terms. The app only keeps what it hands back and what passes the check against your facts.")}</p>
        <p>{aiStart(t)}</p>
        <p>{t("自愿题（性别、种族、残障等）可以在网页上点，也可以在建档的对话里答。在对话里答，那句话会经过你正在用的 AI 和它的服务商，和你打的别的字一样；它问之前会先说明，每题都能选「不想回答」。在网页上点的，AI 看不到。身份、担保和薪资也一样：网页上点的只存在本机，对话里说的会经过 AI。",
          "Voluntary questions (gender, race, disability and so on) can be clicked on the page or answered in the setup chat. What you answer in the chat passes through the AI you use and its provider, like anything else you type there; it says so before it asks, and every one can be declined. What you click on the page your AI does not see. The same goes for status, sponsorship and pay: clicked on the page they stay on this computer; said in the chat they pass through the AI.")}</p>
        <p>{t("接上邮箱以后（可选，只支持 Mac），你的 Claude Code 或 Codex 会去 Gmail 看投过的岗位有没有回音，读到的邮件和你投过的岗位名单会发给它的服务商。它只能看，不能发、删、改。网页只留一句结论、邮件标题、日期，以及信里说的公司、职位和要紧的日子（比如面试日），不存正文。同步的设置和岗位名单存在项目文件夹外面（~/Library/Application Support/open-jobhunt/mail/）；打开了每天自动看，还会有一个定时任务。删项目之前，先在「设置」里点「断开邮箱」。",
          "Once you connect email (optional, Mac only), your Claude Code or Codex looks in Gmail for replies about jobs you applied to; the emails it reads and the list of those jobs go to its provider. It can only read: it cannot send, delete or change anything. The app keeps one sentence, the subject, the date, and the company, job title and key day (an interview, say) the email names, never the text. The sync settings and the list of jobs are kept outside the project folder (~/Library/Application Support/open-jobhunt/mail/), and the daily check, if you turn it on, is a scheduled task on this Mac. Before you delete the project, press \"Disconnect email\" in Settings.")}{" "}
          <Link href="/settings#email-alerts" className="underline">{t("去设置", "Open Settings")}</Link></p>
        <p>{t("授权了填表时，网页会把这一份申请要用的资料交给你浏览器里的插件：姓名、邮箱、电话、所在地、链接、简历和每题的答案。插件把它们填进那家公司的申请表。有些招聘系统在你点 Submit 之前就会收到简历文件。只授权生成材料时，什么都不交给插件。存好的自愿题答案由网页交给插件、填进那家公司的申请表，从不给你的 AI 看。",
          "When you allow form filling, the page hands the extension in your browser what that application needs: name, email, phone, location, links, resume and answers. The extension puts them into that company's form. Some hiring systems receive the resume file before you click Submit. If you allow materials only, nothing is handed to the extension. The voluntary answers on file go from this page to the extension and into that company's form; they are never shown to your AI.")}{" "}
          <Link href="/settings#apply-auth" className="underline">{t("改投递授权", "Change what you let it do")}</Link></p>
      </S>

      <S h={t("岗位从哪里来", "Where jobs come from")}>
        <p>{t("大部分岗位由你的电脑直接从公司的公开招聘页读取。NVIDIA、Amazon、Google 等大公司的岗位来自 Stapply 的公开数据：每天第一次打开「岗位库」时，网页先看一个很小的清单文件，有新数据才弹窗问你要不要下载（写明大小和用途），你点「下载」才开始，第一次约 200 MB，以后通常更少；勾了「以后自动更新，不用每天弹」表示你已同意，之后没有弹窗，打开时直接开始下载。没开网页时不会自己开始。和打开任何网站一样，Stapply 能看到你的网络地址（IP）；你的档案和简历不会发出去，岗位只在你的电脑上筛选，本项目不再转发。可以当天停，也可以在「设置」里长期关掉。",
          "Your computer reads most jobs straight from companies' public job pages. Jobs from big companies such as NVIDIA, Amazon and Google come from Stapply's public data: the first time you open the job library each day, the app looks at a small list file, and if there is new data a pop-up asks whether to download it (with the size and the reason), and it starts only when you press Download; it is about 200 MB the first time and usually less later. Once you tick \"without this pop-up\" you have agreed, and it starts right away when you open the job library. No download starts while no page is open. As with any website, Stapply can see your network (IP) address; your profile and resume are never sent, the jobs are filtered on your computer only, and this project does not pass them on. You can stop it for the day, or turn it off in Settings.")}</p>
        <p>{t("Stapply 对 Workday、Meta、Tesla 用了模拟浏览器的工具来绕过网站的机器人验证。我们自己的程序不这样做：只下载 Stapply 已经公开的文件；自己读招聘页时遇到机器人验证就跳过，不绕过。",
          "Stapply uses browser-simulating tools on Workday, Meta and Tesla to get past those sites' bot checks. This program does not do that: it only downloads the files Stapply already published, and when it meets a bot check while reading a job board itself, it skips the board.")}</p>
      </S>

      <S h={t("担保数据", "Sponsorship data")}>
        <p>{t("岗位上的 H-1B 担保记录来自 USCIS 的公开数据，只代表公司过去的申报情况，不代表某个岗位一定担保。本项目不提供移民法律建议。",
          "The H-1B sponsorship records on jobs come from public USCIS data. They show past filings only and do not promise that a job sponsors. This project does not give immigration legal advice.")}</p>
      </S>
    </div>
  );
}
