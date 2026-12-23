// What one application asks for, decided BEFORE anything is written (the product owner, 2026-12-22: "first see which materials and
// answers this application needs, then tailor; nothing extra, nothing missing"). The writer is told this list and nothing else is
// written; taskSubmit keeps only what is on it. No imports, so a plain Node test can load it.
//
//   the form was read (Greenhouse, Ashby, Lever) .... the resume, a cover letter only where the form has a place for one, and the form's
//                                                     own questions. No "why this company" / "why this job" of our own: when the form
//                                                     asks one, it is one of its questions and is answered there, once.
//   the form cannot be read ahead (Workday, a ...... the resume, the two questions nearly every form asks (why this company, why this job),
//   pasted posting, another site)                    and a cover letter when the posting asks for one or the site is Workday (its
//                                                     documents step takes one; the extension attaches it only where there is a box).
// Either way the posting is read for what the user has to bring themselves (a transcript, a portfolio, a writing sample): said on the
// page, never made up.

export type Also = "transcript" | "portfolio" | "writing_sample";
export type Needs = {
  /** "read": the form's own questions are known; "not_read": they are not, and the usual set is made */
  form: "read" | "not_read";
  cover_letter: boolean;
  /** the form's place for the letter is optional: it is written all the same, and the page says that sending it is the user's choice */
  cover_optional: boolean;
  /** the two short answers of our own (why_company, why_role): only when the form's questions are not known */
  why_answers: boolean;
  /** what the posting or the form asks the user to bring that nobody can write for them */
  also: Also[];
};

// "a cover letter" asked for; "no cover letter" / "cover letter not required" is not
const COVER = /\bcover[\s-]+letters?\b/i;
const NO_COVER = /\b(no|not|without|don'?t|do not|never)\b[^.;\n]{0,30}\bcover[\s-]+letters?\b|\bcover[\s-]+letters?\b[^.;\n]{0,25}(\b(is |are |will )?not|n't) (be )?(required|needed|necessary|accepted|considered|reviewed)\b/i;
// "transcript(s)" not of calls, meetings or the like ("call transcripts", "transcripts of meetings" in a data job)
const GRADES = String.raw`(?<!\b(call|meeting|interview|conversation|chat|audio|video|sales|customer|support|podcast)\s)\btranscripts?\b(?![^.;\n]{0,15}\b(of|from) (calls?|meetings?|interviews?|conversations?))`;
const ALSO: [Also, RegExp][] = [
  // a transcript of grades, not one of calls or meetings ("call transcripts" in a data job)
  ["transcript", new RegExp(`\\b(unofficial|official|academic|college|university|school|undergraduate|graduate)\\s+transcripts?\\b|\\b(submit|include|attach|provide|send|upload|copy of)\\b[^.;\\n]{0,30}${GRADES}|${GRADES}[^.;\\n]{0,25}\\b(required|must be|should be|are to be|to be submitted)\\b`, "i")],
  // "portfolio" is also a word of finance ("portfolio management"): only one to send or link
  ["portfolio", /\b(submit|include|attach|provide|share|send|upload|link to|links? to|along with)\b[^.;\n]{0,40}\bportfolio\b|\bportfolio\b[^.;\n]{0,20}\b(link|url|website|required|of (your )?work)\b/i],
  ["writing_sample", /\bwriting samples?\b/i],
];

/** Does the posting itself ask for a cover letter? */
export const postingAsksLetter = (posting: string) => COVER.test(posting) && !NO_COVER.test(posting);

/** What the posting, or a file box of the form, asks the user to bring. */
export function alsoAsked(posting: string, fileLabels: string[] = []): Also[] {
  // a file box of the form named for it is asked for, whatever its words
  const box: Record<Also, RegExp> = { transcript: /transcript/i, portfolio: /portfolio/i, writing_sample: /writing sample/i };
  return ALSO.filter(([k, re]) => re.test(posting) || fileLabels.some((l) => box[k].test(l))).map(([k]) => k);
}

/** formRead: the form's questions are known. formCover: that form has a place for a cover letter. workday: a Workday job, whose form is
 *  behind a sign-in. */
export function needsOf(o: { formRead: boolean; formCover: boolean; coverRequired?: boolean; workday: boolean; posting: string; fileLabels?: string[] }): Needs {
  const cover = o.formRead ? o.formCover : o.workday || postingAsksLetter(o.posting);
  return {
    form: o.formRead ? "read" : "not_read",
    cover_letter: cover,
    cover_optional: cover && o.formRead && o.coverRequired === false,
    why_answers: !o.formRead,
    also: alsoAsked(o.posting, o.fileLabels),
  };
}

/** The list as the user reads it on the job's page: "一页简历 · 求职信 · 表上 3 道题". asked: how many of the form's questions the AI writes.
 *  pasted: the user pasted the posting (no form, no extension). */
export function needsText(n: Needs, asked: number, zh: boolean, pasted = false): { title: string; has: string; also: string | null; note: string | null } {
  const parts = zh ? ["一页简历"] : ["a one-page resume"];
  if (n.cover_letter) parts.push(zh ? (n.cover_optional ? "求职信（表上是选填）" : "求职信") : (n.cover_optional ? "a cover letter (optional on the form)" : "a cover letter"));
  if (n.form === "read" && asked) parts.push(zh ? `表上 ${asked} 道要写的题` : `${asked} written question${asked === 1 ? "" : "s"} on the form`);
  if (n.why_answers) parts.push(zh ? "「为什么想加入」「为什么适合」两段" : "\"Why this company\" and \"Why you fit\"");
  const ALSO_WORDS: Record<Also, [string, string]> = { transcript: ["成绩单", "a transcript"], portfolio: ["作品集", "a portfolio"], writing_sample: ["写作样本", "a writing sample"] };
  const also = n.also.length ? n.also.map((a) => ALSO_WORDS[a][zh ? 0 : 1]).join(zh ? "、" : ", ") : null;
  const read = n.form === "read";
  return {
    title: read ? (zh ? "这份申请要：" : "This application asks for: ") : (zh ? "申请表读不到，先按最常见的准备：" : "The form can't be read ahead, so the usual set is ready: "),
    has: parts.join(zh ? " · " : ", "),
    also: also && (zh ? `原帖还要${also}，要你自己准备，AI 不会替你写。` : `The posting also asks for ${also}. Please prepare ${n.also.length === 1 ? "it" : "them"} yourself; the AI does not write ${n.also.length === 1 ? "it" : "them"}.`),
    note: read ? null : pasted ? (zh ? "这份是你贴进来的岗位，去对方网站投的时候，按表上实际要的挑着用。" : "You pasted this job: on the company's site, use what its form actually asks for.")
      : zh ? "打开申请页后，插件只填对得上的格子，其余的按表上实际要的挑着用。" : "On the form, the extension fills only the boxes that match; use the rest as the form asks.",
  };
}
