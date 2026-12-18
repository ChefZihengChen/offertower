import type { T } from "@/lib/i18n";

// "大公司岗位" in Settings. A stand-in until the big-company line (its BigCompanies, now app/profile/BigCompanies.tsx on that
// line) is merged: then this whole file is replaced by it, with bigCompaniesSummary (the one line beside the title) from that
// line. The settings page only places these two. Until then it says the one way the library is updated on this version.

/** The line beside the title. */
export const bigCompaniesSummary = (t: T) => t("跟你的 AI 说「刷新岗位」", "Tell your AI \"refresh jobs\"");

export function BigCompanies({ t }: { t: T }) {
  return (
    <p className="max-w-3xl text-sm text-slate-600" data-big-companies>
      {t("岗位库怎么更新：在 Claude Code、Codex 或 Antigravity 里打开这个项目文件夹，跟你的 AI 说「刷新岗位」。新抓到的岗位会出现在岗位库里。",
        "How the job library is updated: open this project folder in Claude Code, Codex or Antigravity and tell your AI \"refresh jobs\". The new jobs show up in the job library.")}
    </p>
  );
}
