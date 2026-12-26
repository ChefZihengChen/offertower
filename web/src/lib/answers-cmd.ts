import "server-only";
import { LOCAL_ZONE } from "./feed";
import { catOf, dayIn, flat, NEVER, plainYesNo, startAnswerOk, yesNo, type Fail, type Item } from "./answers";
import { adjustSaid, fallbackSaid, floorSaid, numbersSaid, placeSaid, type SalaryData } from "./salary-rule";
import { answers } from "./answers-server";

// `node oj.mjs answers list | set | remove` (lib/agent.ts is the door; lib/guard/agent-commands.ts runs each through the guard): the user's saved
// answers to the common form questions (lib/answers.ts). Reading them is a private read (the answers are the user's own words); every change needs
// `said`, the user's own words, and is kept as the AI's (by "ai", with what the user said); the page shows who changed what. The expected salary's
// figures are given to the AI only with `answers list --reveal` (logged on its own, as `profile get --reveal` is); without it the AI sees that a
// salary is set and which way (default, fixed, self, range with its place). The log row says the action and which kind of question, never the answer.
type Out = { status: number; body: Record<string, unknown> };
const ok = (body: Record<string, unknown>): Out => ({ status: 200, body: { ok: true, ...body } });
const needs = (code: string, body: Record<string, unknown> = {}): Out => ({ status: 422, body: { ok: false, code, ...body } });

// the way the salary is answered without its figures: the place in the posted range is no figure of the user's, their floor and their own figure are
const ruleSeen = (d: SalaryData | null) => (d?.mode === "range" ? { mode: d.mode, at: d.at, ...(d.adjust ? { adjust: d.adjust } : {}), has_floor: d.floor != null, fallback: d.fallback } : { mode: d?.mode ?? "default" });
// the salary's figures (and what the user said about them) are left out unless `reveal`
const view = (i: Item, reveal = false) => {
  const hide = i.kind === "salary" && !reveal;
  return { key: i.key, name: i.name.en, kind: i.kind, set: i.set, ...(i.profile ? { from_profile: true } : {}),
    ...(i.set ? { ...(hide ? { salary: ruleSeen(i.data), figures_hidden: true } : { answer: i.answer, ...(i.data ? { salary: i.data } : {}) }), by: i.by, at: i.at, ...(i.said && !hide ? { said: i.said } : {}) } : { default: i.fallback.en }),
    ...(i.expires_on ? { expires_on: i.expires_on, ...(i.expired ? { expired: true } : {}) } : {}), version: i.version };
};
const bad = (f: Fail): Out => needs(f.code, { ...f, ...(f.current ? { current: view(f.current) } : {}) });

export async function answersList(userId: string, reveal = false): Promise<Out> {
  const l = await answers.list(userId, LOCAL_ZONE);
  return ok({ items: l.items.map((i) => view(i, reveal)), count: l.count, never_kept: NEVER.map((n) => n.name.en),
    ...(reveal ? {} : { salary_note: "The expected salary's figures are not shown here. `answers list --reveal` shows them (logged on its own) when you need them, for example to check what the user said. Saving one does not need them." }),
    how: "Each item is one common question every form asks. `set: false` means nothing is saved: the default in `default` is what happens. Save one with `answers set` ({ key, said (the user's own words, required), version (from this list, left out when `set` is false and `version` is 0) } and the answer: { answer: \"Yes\" | \"No\" } for yes/no kinds, { answer: \"...\" } (the user's words, at most 200 characters) for text kinds, and for key salary one of { mode: \"default\" }, { mode: \"self\" }, { mode: \"fixed\", min, max, period: \"year\" | \"hour\" }, or the user's own rule { mode: \"range\", at, adjust, floor, fallback, min, max, period }: at is the place in the posted range from 0 (its bottom) to 100 (its top), 50 is the median; adjust (optional) is a percent added or taken off (5, -5); floor (optional) is the least they take; fallback says what happens when no range is posted, \"self\" (left to them) or \"fixed\" (their own min and max); period is needed with a floor or a fixed fallback. Every figure, the place and the percent must be in `said`. When the user states a rule of their own (\"按中位数填\", \"范围的 70%\", \"最高数，没写就 12 万\"), save it this way at once: never tell them it is not supported. If part of it does not fit these fields, save the nearest rule that does and say in one line what it will do. A start date is one full day the user named in `said` (with its year; without a year in `said` only the next such day from today), or \"Immediately\" / \"As soon as possible\" / \"Two weeks after an offer\" only when `said` says the same, or a month and year `said` also names; anything else is refused (`not_in_said`). A yes/no kind is saved only when `said` is a plain yes or no to that very question (like \"愿意\", \"可以\", \"no\", \"不愿意搬家\") and the same way as your answer: any other word in it (a place, \"but\", \"depends\", \"应该\", \"只\", a second topic, or a word like every / always / all / 所有 / 每次 that is not a standing answer such as \"都答是\") means a condition or a doubt, and nothing is saved (`not_plain`): ask the user one clear question (\"这题每张表都答是，还是都答否？有条件的就不存，留给用户每次自己答\") and use their plain reply as `said`, or save nothing. Optional expires_on (YYYY-MM-DD, or \"none\"): start_date (it ends on the day it names, or after 90 days, whichever is later) and return_school (90 days) expire when you say nothing. Delete one with `answers remove` ({ key, version, said }). Never save an answer the user did not give. Sponsorship, work authorization, identity, a criminal record, relatives, a non-compete, signatures and voluntary questions are never kept here." });
}

/** set | remove. body: { key, said, version, ... }. */
export async function answersWrite(userId: string, sub: string, body: Record<string, unknown>): Promise<Out> {
  const said = flat(body.said);
  if (!said) return needs("said_required", { message: "Send `said`: the user's own words that asked for this. Nothing was saved." });
  const key = typeof body.key === "string" ? body.key : "";
  if (sub === "set") {
    const cat = catOf(key);
    // the figures of a salary are the user's: each must be in their own words (an AI cannot make up a number)
    if (cat?.kind === "salary" && (body.mode === "fixed" || body.mode === "range")) {
      const said2 = numbersSaid(said);
      // (a rule that leaves the question to the user when no range is posted has no figure of its own: min and max are not kept then)
      const given = (body.mode === "fixed" ? [body.min, body.max] : [body.floor, ...(body.fallback === "fixed" ? [body.min, body.max] : [])]).filter((v) => v != null && v !== "").map((v) => Number(String(v).replace(/[,$\s]/g, "")));
      if (given.some((n) => Number.isFinite(n) && !said2.includes(n)))
        return needs("not_in_said", { message: "A figure you sent is not in `said`. Save only the numbers the user wrote or said; ask them for the figure, then put their sentence in `said`. Nothing was saved." });
    }
    // the place in the range and the percent added are the user's too: the word for it ("中位数", "the top") or the number must be in what they said
    if (cat?.kind === "salary" && body.mode === "range") {
      const at = Number(body.at), adjust = body.adjust == null || body.adjust === "" ? 0 : Number(body.adjust);
      if (Number.isInteger(at) && at >= 0 && at <= 100 && !placeSaid(at, said))
        return needs("not_in_said", { message: `\`said\` does not name the place in the posted range you sent (at: ${at}). 0 is the bottom, 25 a quarter of the way up, 50 the median, 75 three quarters, 100 the top; any other whole percent is fine too. Send the place the user named, or ask them which one. Nothing was saved.` });
      if (Number.isFinite(adjust) && adjust !== 0 && !adjustSaid(adjust, said))
        return needs("not_in_said", { message: "The percent in `adjust` is not in `said` that way (5 = \"plus 5%\", -5 = \"minus 5%\", -10 = \"打九折\"). Send the percent as the user said it; when their words are unclear, ask them once. Do not drop a percent they asked for. Nothing was saved." });
      if (body.floor != null && body.floor !== "" && !floorSaid(said))
        return needs("not_in_said", { message: "`floor` is the least the user would put, and `said` names no such figure. A figure for postings with no range is `fallback: \"fixed\"` with `min`. Nothing was saved." });
      if (body.fallback === "fixed" && !fallbackSaid(said))
        return needs("not_in_said", { message: "`min` is the figure for postings with no range, and `said` gives only a least figure: that one is `floor`. Ask the user what to put when no range is posted, or leave `fallback` out. Nothing was saved." });
    }
    // a start date is what the user named (a day, or a plain phrase like "Immediately"): the same day or phrase must be in their words (an AI cannot pick one)
    let input = body;
    if (cat?.key === "start_date") {
      const c = startAnswerOk(body.answer, said, dayIn(LOCAL_ZONE, new Date()));
      if (!c.ok) return needs("not_in_said", { message: `${c.why} Nothing was saved.` });
      input = { ...body, answer: c.answer };
    }
    // a yes or no is saved only from the user's plain yes or no to this very question; any other word is a condition or a doubt: the AI asks once more
    if (cat?.kind === "yesno" && yesNo(body.answer) && !plainYesNo(cat.key, said, body.answer))
      return needs("not_plain", { message: "This question can only be saved as a plain Yes or No, and `said` is not one (it holds more than a yes or no to this question, or says the other way). Nothing was saved. Ask the user one clear question: \"这题每张表都答是，还是都答否？有条件的就不存，留给用户每次自己答。\" (Do every form get a yes, or every form a no? With a condition, nothing is saved and you answer each time yourself.) If they answer plainly, send their answer as `said` (for example \"都答是\" / \"always yes\"). If the user's words are half yes and half no (like \"周末可以，夜班不行\"), split them into two entries, one per kind, each saved with its own half-sentence as `said` (\"周末可以\" for weekends Yes, \"夜班不行\" for nights No). Night shifts and weekends are the only two shift kinds: evenings and holidays are neither, so do not save them under either one. Words of range or frequency (every, always, all, 每次, 所有, 全部) outside a fixed standing answer (\"都答是\", \"always yes\", \"yes to all\") also mean a partial answer (\"can't work every weekend\" is not a No): nothing is saved. Ask ONCE only: if this question is refused a second time, do not ask again and do not try other wording: save nothing, tell the user this question will be left to them on every form, or that they can set it themselves at /settings#your-answers (Settings, Your answers). 这题只能存无条件的是/否；有条件的请留空，让用户每次自己答。只问一次：第二次还被拒，就别再问了，什么也不存，告诉用户这题以后每次留给他自己答，或请他自己到「设置 › 你的答案」(/settings#your-answers) 里点。" });
    const r = await answers.set(userId, key, input, body.version, "ai", said, LOCAL_ZONE);
    return r.ok ? ok({ changed: view(r.item), ...(r.unchanged ? { unchanged: true } : {}), note: "Materials already made follow this answer on their own: nothing needs to be tailored again." }) : bad(r);
  }
  if (sub === "remove") {
    const r = await answers.remove(userId, key, body.version, "ai", said, LOCAL_ZONE);
    return r.ok ? ok({ removed: { key: r.removed.key }, note: "That kind of question is back to the default way." }) : bad(r);
  }
  return needs("unknown_command", { message: "answers list | set <file> | remove <file>" });
}
