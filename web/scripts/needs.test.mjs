// What one application asks for, worked out before anything is written (src/lib/needs.ts; the product owner, 2026-12-22: "first see what
// the application needs, then write only that, nothing extra and nothing missing"). Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { alsoAsked, needsOf, needsText, postingAsksLetter } from "../src/lib/needs.ts";

test("a form that was read: only its own questions, a letter only where it has a place for one, no answers of our own", () => {
  assert.deepEqual(needsOf({ formRead: true, formCover: false, workday: false, posting: "Please include a cover letter." }),
    { form: "read", cover_letter: false, cover_optional: false, why_answers: false, also: [] });
  assert.equal(needsOf({ formRead: true, formCover: true, workday: false, posting: "" }).cover_letter, true);
  // an optional place on the form: written, and the page says it is optional
  const opt = needsOf({ formRead: true, formCover: true, coverRequired: false, workday: false, posting: "" });
  assert.deepEqual([opt.cover_letter, opt.cover_optional], [true, true]);
  assert.match(needsText(opt, 0, true).has, /求职信（表上是选填）/);
});

test("a form that cannot be read: the usual set, a letter when the posting asks for one or the job is on Workday", () => {
  const n = (posting, workday = false) => needsOf({ formRead: false, formCover: false, workday, posting });
  assert.deepEqual(n("We build shuttles."), { form: "not_read", cover_letter: false, cover_optional: false, why_answers: true, also: [] });
  assert.equal(n("Please attach a resume and cover letter.").cover_letter, true);
  assert.equal(n("No cover letter needed.").cover_letter, false);
  assert.equal(n("A cover letter is not required.").cover_letter, false);
  assert.equal(n("Cover letters are not accepted.").cover_letter, false);
  assert.equal(n("Cover letters aren't required.").cover_letter, false);
  assert.equal(n("Cover letters won't be accepted.").cover_letter, false);
  assert.equal(n("We build shuttles.", true).cover_letter, true);
  assert.equal(postingAsksLetter("Cover-letter optional"), true);
});

test("what the user brings themselves is named, never written: a transcript, a portfolio to send, a writing sample", () => {
  assert.deepEqual(alsoAsked("Submit your resume and an unofficial transcript. Please include a link to your portfolio and a writing sample."), ["transcript", "portfolio", "writing_sample"]);
  // a transcript of calls is no transcript of grades
  assert.deepEqual(alsoAsked("You will analyze customer call transcripts with Python."), []);
  assert.deepEqual(alsoAsked("Attach call transcripts to support tickets. Upload meeting transcripts to the CRM."), []);
  assert.deepEqual(alsoAsked("Transcripts must be submitted with your application."), ["transcript"]);
  assert.deepEqual(alsoAsked("Please upload a copy of your transcript."), ["transcript"]);
  // portfolio management is finance, not a portfolio to send
  assert.deepEqual(alsoAsked("You will support portfolio management and risk."), []);
  assert.deepEqual(alsoAsked("", ["Transcript"]), ["transcript"]);
  const t = needsText(needsOf({ formRead: true, formCover: true, workday: false, posting: "Include your transcript." }), 3, true);
  assert.equal(t.title, "这份申请要：");
  assert.equal(t.has, "一页简历 · 求职信 · 表上 3 道要写的题");
  assert.match(t.also, /成绩单/);
  assert.equal(t.note, null);
  const u = needsText(needsOf({ formRead: false, formCover: false, workday: false, posting: "" }), 0, false);
  assert.match(u.has, /Why this company/);
  assert.match(u.title, /can't be read ahead/, "a guess is not called what the application asks for");
  assert.ok(u.note);
  assert.match(needsText(needsOf({ formRead: false, formCover: false, workday: false, posting: "" }), 0, true, true).note, /你贴进来的岗位/);
});
