// What `node oj.mjs track submit` tells the AI after it handed in progress: what really happened, in the words of the pages the user sees.
// Plain text in, plain text out (no server imports), so a test can run it.

export type SubmitResult = { auto: number; autoCards: number[]; proposed: number; proposedPick?: number; proposedConfirm?: number; proposedNew?: number; marked?: number[]; made?: number[]; recorded: number; skipped: { index: number; reason: string }[] };
export type Note = { zh: string; en: string };

export function submitNote(r: SubmitResult): Note {
  const { recorded } = r;
  // letters that confirm an application are said in their own words: a waiting job marked as applied, a new job in the list
  const marked = r.marked ?? [], made = r.made ?? [];
  const autoCards = r.autoCards.filter((c) => !marked.includes(c) && !made.includes(c)), auto = r.auto - marked.length - made.length;
  const n = r.proposed, noJob = r.skipped.filter((s) => s.reason === "no_job").length, nSkip = r.skipped.length - noJob;
  const list = (ids: number[], sep: string) => ids.map((c) => `#${c}`).join(sep);
  const cards = (sep: string) => list(autoCards, sep);
  const receipts: Note | null = marked.length || made.length
    ? { zh: `${marked.length ? `按投递确认信把 ${marked.length} 个岗位标成了已投（${list(marked, "、")}）` : ""}${marked.length && made.length ? "，" : ""}${made.length ? `按投递确认信新建了 ${made.length} 条跟进（${list(made, "、")}）` : ""}，用户可以在投递跟进页撤销。`,
        en: `${[marked.length ? `${marked.length} job${marked.length > 1 ? "s" : ""} marked as applied from confirmation emails (${list(marked, ", ")})` : "", made.length ? `${made.length} new job${made.length > 1 ? "s" : ""} added from confirmation emails (${list(made, ", ")})` : ""].filter(Boolean).join("; ")}; the user can undo this on the tracking page.` }
    : null;
  // a suggestion that names one job took effect at once (undoable on the tracking page); one that cannot tell which job waits for the user
  const did: Note | null = auto
    ? { zh: `${auto} 条已直接改好岗位的状态（岗位 ${cards("、")}），用户可以在投递跟进页撤销。`,
        en: `${auto} change${auto > 1 ? "s were" : " was"} made to the job${auto > 1 ? "s" : ""} right away (${cards(", ")}); the user can undo ${auto > 1 ? "them" : "it"} on the tracking page.` }
    : null;
  const rec: Note | null = recorded
    ? { zh: `对话里记下 ${recorded} 条。`, en: `${recorded} thing${recorded > 1 ? "s" : ""} the user said in the chat ${recorded > 1 ? "were" : "was"} recorded.` }
    : null;
  // Two kinds of question wait on the tracking page, under one heading ("这封邮件要你选一下" for one, "这 N 封邮件要你选一下" for several; N counts every waiting one):
  // the email fits several jobs (the buttons are the job names and "都不是" / "None of these"), or it fits one job but changing it needs the user's word
  // (a step back, the user's own later change, a different reading the second time: the buttons are "改成 X" / "不改", "Change to X" / "Keep it").
  const pick = r.proposedPick ?? n - (r.proposedNew ?? 0), confirm = r.proposedConfirm ?? 0;
  const title = (k: number): Note => ({ zh: k === 1 ? "“这封邮件要你选一下”" : `“这 ${k} 封邮件要你选一下”`, en: k === 1 ? "\"This email needs you to pick\"" : `"${k} emails need you to pick"` });
  const waitPick: Note | null = pick
    ? { zh: `${pick} 封邮件对不上具体岗位，没有改任何岗位：用户在投递跟进页顶部${title(n).zh}里点岗位名，或点“都不是”才算数。`,
        en: `${pick} email${pick > 1 ? "s" : ""} could not be matched to one job and nothing was changed for ${pick > 1 ? "them" : "it"}: under the heading ${title(n).en} at the top of the tracking page, it counts only when the user clicks a job name or "None of these".` }
    : null;
  const waitConfirm: Note | null = confirm
    ? { zh: `${confirm} 封邮件对上了一个岗位，但要用户点头才改，没有改：用户在${title(n).zh}里点“改成…”，或点“不改”。`,
        en: `${confirm} email${confirm > 1 ? "s" : ""} matched one job but ${confirm > 1 ? "need" : "needs"} the user's word first, so nothing was changed: under ${title(n).en} the user clicks "Change to …" or "Keep it".` }
    : null;
  const fresh = r.proposedNew ?? 0;
  const waitNew: Note | null = fresh
    ? { zh: `${fresh} 封投递确认信拿不准是哪个岗位，没有改：用户在${title(n).zh}里点岗位名、“新建一条跟进”或“不用记”。`,
        en: `${fresh} confirmation email${fresh > 1 ? "s" : ""} could not be placed for sure, so nothing was changed: under ${title(n).en} the user clicks a job, "Add as a new job" or "Don't record it".` }
    : null;
  const waits = [waitPick, waitConfirm, waitNew].filter((x): x is Note => !!x);
  const wait: Note | null = waits.length ? { zh: waits.map((x) => x.zh).join(""), en: waits.map((x) => x.en).join(" ") } : null;
  const none: Note | null = noJob
    ? { zh: `${noJob} 封邮件说的公司不在已投的岗位里，没有记。`, en: `${noJob} email${noJob > 1 ? "s are" : " is"} about a company that is not among the applied jobs, so ${noJob > 1 ? "they were" : "it was"} not recorded.` }
    : null;
  const skip: Note | null = nSkip && (did || rec || wait || receipts || none)
    ? { zh: `跳过 ${nSkip} 条（已是同样的状态，或已有同样的建议）。`, en: `${nSkip} ${nSkip > 1 ? "were" : "was"} skipped (already in that stage, or the same suggestion is already there).` }
    : null;
  const parts = [did, receipts, rec, wait, none, skip].filter((x): x is Note => !!x);
  if (parts.length) return { zh: parts.map((x) => x.zh).join(""), en: parts.map((x) => x.en).join(" ") };
  // nothing happened: "no change" only here, when everything was skipped
  return r.skipped.every((x) => x.reason === "same_stage")
    ? { zh: "和现在的状态一样，没有改动。", en: "Same as the current stage: nothing was changed." }
    : { zh: "没有新的改动（同样的邮件已经在等用户选，或已处理过）。", en: "Nothing new: the same email is already waiting for the user to pick, or was dealt with before." };
}
