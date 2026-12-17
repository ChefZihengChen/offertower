// What `node oj.mjs track submit` tells the AI after it handed in progress: what really happened, in the words of the pages the user sees.
// Plain text in, plain text out (no server imports), so a test can run it.

export type SubmitResult = { auto: number; autoCards: number[]; proposed: number; recorded: number; skipped: { index: number; reason: string }[] };
export type Note = { zh: string; en: string };

export function submitNote(r: SubmitResult): Note {
  const { auto, autoCards, recorded } = r;
  const n = r.proposed, nSkip = r.skipped.length;
  const cards = (sep: string) => autoCards.map((c) => `#${c}`).join(sep);
  // a suggestion that names one job took effect at once (undoable on the tracking page); one that cannot tell which job waits for the user
  const did: Note | null = auto
    ? { zh: `${auto} 条已直接改好岗位的状态（岗位 ${cards("、")}），用户可以在投递跟进页撤销。`,
        en: `${auto} change${auto > 1 ? "s were" : " was"} made to the job${auto > 1 ? "s" : ""} right away (${cards(", ")}); the user can undo ${auto > 1 ? "them" : "it"} on the tracking page.` }
    : null;
  const rec: Note | null = recorded
    ? { zh: `对话里记下 ${recorded} 条。`, en: `${recorded} thing${recorded > 1 ? "s" : ""} the user said in the chat ${recorded > 1 ? "were" : "was"} recorded.` }
    : null;
  const wait: Note | null = n
    ? { zh: `${n} 封邮件对不上具体岗位，没有改任何岗位：投递跟进页顶部会写“这 ${n} 封邮件要你选一下”，用户点岗位名，或点“都不是”才算数。`,
        en: `${n} email${n > 1 ? "s" : ""} could not be matched to one job and nothing was changed for ${n > 1 ? "them" : "it"}: the top of the tracking page says "${n} email${n > 1 ? "s need" : " needs"} you to pick", and it counts only when the user clicks a job name or "None of these".` }
    : null;
  const skip: Note | null = nSkip && (did || rec || wait)
    ? { zh: `跳过 ${nSkip} 条（已是同样的状态，或已有同样的建议）。`, en: `${nSkip} ${nSkip > 1 ? "were" : "was"} skipped (already in that stage, or the same suggestion is already there).` }
    : null;
  const parts = [did, rec, wait, skip].filter((x): x is Note => !!x);
  if (parts.length) return { zh: parts.map((x) => x.zh).join(""), en: parts.map((x) => x.en).join(" ") };
  // nothing happened: "no change" only here, when everything was skipped
  return r.skipped.every((x) => x.reason === "same_stage")
    ? { zh: "和现在的状态一样，没有改动。", en: "Same as the current stage: nothing was changed." }
    : { zh: "没有新的改动（同样的邮件已经在等用户选，或已处理过）。", en: "Nothing new: the same email is already waiting for the user to pick, or was dealt with before." };
}
