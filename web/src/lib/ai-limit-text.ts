import type { T } from "./i18n";

// What the page says when an AI call was refused: no key, or the daily spending cap (lib/claude.ts). Shared by the pages and the
// client components, so it imports nothing from the server.

export type AiLimitInfo = { code: string; purpose: string; limit: number };

/** A refused call reaches a page either as the 429 body or, for a pack, as the card's prep_error "ai_limit:code:purpose:limit". */
export function parseAiLimit(v: unknown): AiLimitInfo | null {
  if (v && typeof v === "object" && (v as { error?: string }).error === "ai_limit") {
    const o = v as { code: string; purpose: string; limit: number };
    return { code: o.code, purpose: o.purpose, limit: Number(o.limit) };
  }
  const m = typeof v === "string" ? /^ai_limit:(\w+):(\w+):([\d.]+)$/.exec(v) : null;
  return m ? { code: m[1], purpose: m[2], limit: Number(m[3]) } : null;
}

export function aiLimitText(t: T, x: AiLimitInfo): string {
  if (x.code === "no_key")
    return t("这一步交给你自己的 AI：在 Claude Code、Codex 或 Antigravity 里打开这个项目文件夹，说“开始”（或页面上提示的那句话）。想让网页直接调用 AI，也可以在 .env.local 里填 ANTHROPIC_API_KEY（可选）。",
             "Hand this step to your own AI: open this project folder in Claude Code, Codex or Antigravity and say “start” (or the sentence the page shows). To let the app call AI itself, you can also put ANTHROPIC_API_KEY in .env.local (optional).");
  if (x.code === "budget" && x.limit === 0)
    return t("AI 功能已关闭（.env.local 里 AI_DAILY_BUDGET_USD=0）；岗位推送、搜索和贴链接照常能用。", "AI features are switched off (AI_DAILY_BUDGET_USD=0 in .env.local); the feed, search and links still work.");
  if (x.code === "budget")
    return t(`今天的 AI 花费到了你设的上限（${x.limit} 美元），AI 功能暂停到明天 0 点（本机时间）。要提高上限，改 .env.local 里的 AI_DAILY_BUDGET_USD 并重启。岗位推送、搜索和贴链接照常能用。`,
             `Today's AI spending reached your cap ($${x.limit}), so AI features pause until midnight (this computer's time). To raise it, change AI_DAILY_BUDGET_USD in .env.local and restart. The feed, search and links still work.`);
  if (x.code === "busy")
    return t("同时在跑的 AI 任务太多，这一个没能开始。等一两分钟再试一次就可以，今天的额度并没有用完。",
             "Too many AI tasks were running at once, so this one could not start. Try again in a minute or two; today's budget is not used up.");
  return t("AI 这一步没能完成，请稍后再试。", "The AI step could not run. Please try again later.");
}
