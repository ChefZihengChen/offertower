// What `track submit` says back to the AI: what happened, in the words of the pages that exist (fictional numbers only).
import test from "node:test";
import assert from "node:assert/strict";
import { submitNote } from "../src/lib/submit-note.ts";

const R = (o = {}) => ({ auto: 0, autoCards: [], proposed: 0, recorded: 0, skipped: [], ...o });

test("a change made at once is said as made, with the job and where to undo it; never 'nothing was changed'", () => {
  const n = submitNote(R({ auto: 1, autoCards: [12] }));
  assert.match(n.en, /^1 change was made to the job right away \(#12\); the user can undo it on the tracking page\.$/);
  assert.match(n.zh, /1 条已直接改好岗位的状态（岗位 #12）/);
  const m = submitNote(R({ auto: 2, autoCards: [3, 4] }));
  assert.match(m.en, /2 changes were made to the jobs right away \(#3, #4\); the user can undo them/);
  assert.doesNotMatch(n.en + n.zh + m.en, /nothing was changed|没有改动/);
});

test("emails that wait for a pick are described as the page shows them (top line, job name, 'None of these'); the old words are gone", () => {
  const one = submitNote(R({ proposed: 1, proposedPick: 1, proposedConfirm: 0 }));
  assert.match(one.en, /^1 email could not be matched to one job and nothing was changed for it: under the heading "This email needs you to pick" at the top of the tracking page, it counts only when the user clicks a job name or "None of these"\.$/);
  assert.match(one.zh, /“这封邮件要你选一下”.*点岗位名，或点“都不是”/);
  const many = submitNote(R({ proposed: 3, proposedPick: 3, proposedConfirm: 0 }));
  assert.match(many.en, /^3 emails could not be matched .* for them: under the heading "3 emails need you to pick"/);
  assert.match(many.zh, /“这 3 封邮件要你选一下”/);
  for (const t of [one.en, one.zh, many.en, many.zh]) assert.doesNotMatch(t, /待你确认|waiting for you|点“对”|clicks yes/);
});

test("a question about one job (a step back, the user's own later change, a second reading) is told apart from a pick between jobs: its buttons are 'Change to' / 'Keep it'", () => {
  const c = submitNote(R({ proposed: 1, proposedPick: 0, proposedConfirm: 1 }));
  assert.match(c.en, /^1 email matched one job but needs the user's word first, so nothing was changed: under "This email needs you to pick" the user clicks "Change to …" or "Keep it"\.$/);
  assert.match(c.zh, /对上了一个岗位，但要用户点头才改.*“改成…”.*“不改”/);
  assert.doesNotMatch(c.en + c.zh, /None of these|都不是/, "the other kind's buttons are not named");
  const both = submitNote(R({ proposed: 3, proposedPick: 2, proposedConfirm: 1 }));
  assert.match(both.en, /2 emails could not be matched.*"3 emails need you to pick".*1 email matched one job but needs/);
  assert.match(both.zh, /2 封邮件对不上具体岗位.*“这 3 封邮件要你选一下”.*1 封邮件对上了一个岗位/);
  assert.match(submitNote(R({ proposed: 1 })).en, /could not be matched to one job/, "an older result without the split counts as a pick");
});

test("a mixed submit says each part: changed, recorded from the chat, waiting, skipped", () => {
  const n = submitNote(R({ auto: 1, autoCards: [7], recorded: 2, proposed: 1, skipped: [{ index: 3, reason: "duplicate" }] }));
  assert.match(n.en, /1 change was made.*2 things the user said in the chat were recorded\..*1 email could not be matched.*1 was skipped/);
  assert.match(n.zh, /1 条已直接改好.*对话里记下 2 条。.*1 封邮件.*跳过 1 条/);
  assert.match(submitNote(R({ recorded: 1 })).en, /^1 thing the user said in the chat was recorded\.$/);
  assert.match(submitNote(R({ auto: 1, autoCards: [1], skipped: [{ index: 1, reason: "same_stage" }, { index: 2, reason: "duplicate" }] })).en, /2 were skipped/);
});

test("'no change' appears only when everything was skipped", () => {
  assert.equal(submitNote(R({ skipped: [{ index: 0, reason: "same_stage" }] })).en, "Same as the current stage: nothing was changed.");
  assert.match(submitNote(R({ skipped: [{ index: 0, reason: "duplicate" }] })).en, /^Nothing new: the same email is already waiting/);
});
