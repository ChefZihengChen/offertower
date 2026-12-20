// What the user's AI is told when a command of the chat AI is turned away because of a stop. One place, so that the app's
// answer (agent-commands.ts), `node oj.mjs` and the Claude Code hook (tools/ai-guard-hook.mjs) say the same thing.
// Three levels: "all" (everything is stopped), "kind" (only the AI that talks with the user is stopped), "job" (one job).
// `code` is what programs read and stays as it was: card_stopped for one job, ai_stopped for the others; `scope` is new.
// The button names are the web page's (components/guard-text.ts): "Resume AI" (恢复 AI) for the red bar, "Resume" (继续) on a kind's line and in the list of jobs (a test checks they exist).

const TEXTS = {
  all: {
    code: "ai_stopped",
    message: "All AI is stopped, so this was not done. Tell the user: to go on, press \"Resume AI\" at the top of the web page. You cannot do that for them.",
    zh: "所有 AI 已停下，这一步没做。告诉用户：要继续，请在网页页顶点「恢复 AI」；你没有办法替他恢复。",
  },
  kind: {
    code: "ai_stopped",
    message: "Only one kind of AI is stopped: the AI that talks with the user (you), so this was not done. Everything else goes on as usual. Tell the user: to go on, press \"Resume\" on that line at the top of the web page. You cannot do that for them.",
    zh: "只暂停了「和你对话的 AI」这一类，这一步没做；其他部分照常。告诉用户：要继续，请在网页页顶那一行点「继续」；你没有办法替他继续。",
  },
  job: {
    code: "card_stopped",
    message: "AI for this job was stopped, so this was not done. Tell the user: to go on, press \"Resume\" for this job in the list at the top of the web page (open it with \"Show which\"). You cannot do that for them. Other jobs are not affected.",
    zh: "这个岗位的 AI 已暂停，这一步没做。告诉用户：要继续，请在网页页顶的清单里（点「看是哪几个」展开）给这个岗位点「继续」；你没有办法替他继续。别的岗位不受影响。",
  },
};

/** The answer body for a stop level ("all" | "kind" | "job"); anything else counts as "all". */
export function stopBody(level) {
  const l = TEXTS[level] ? level : "all";
  return { ok: false, code: TEXTS[l].code, scope: l, ...(l === "kind" ? { kind: "chat" } : {}), message: TEXTS[l].message, zh: TEXTS[l].zh };
}

/** The same, as the one text the hook shows (Chinese, then English). */
export function stopReason(level) {
  const l = TEXTS[level] ? level : "all";
  return `${TEXTS[l].zh}\n${TEXTS[l].message}`;
}
