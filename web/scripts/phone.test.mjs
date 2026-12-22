// The phone of the resume header (lib/phone.ts, lib/required.ts headerProblem): one way of writing it, refused with the reason when it
// does not fit its country, and a number from before the check is neither rewritten nor in the way. All numbers are invented.
import assert from "node:assert/strict";
import test from "node:test";
import { bothWays, codeIn, phoneOnFile, readPhone, shownPhone } from "../src/lib/phone.ts";
import { headerProblem } from "../src/lib/required.ts";

const read = (s, code) => { const r = readPhone(s, code); return r.ok ? r.value : r.why; };

test("a number that fits is written one way, whatever way it was typed", () => {
  for (const s of ["6175550123", "617-555-0123", "(617) 555-0123", "+16175550123", "+1 (617) 555-0123", "1 617 555 0123", "1-617-555-0123", "001 617 555 0123", "617.555.0123", "６１７５５５０１２３"])
    assert.equal(read(s), "+1 617 555 0123", s);
  for (const [s, code] of [["13800138000", "86"], ["138 0013 8000", "86"], ["8613800138000", "86"], ["+86 138-0013-8000", "1"]]) assert.equal(read(s, code), "+86 138 0013 8000", s);
  assert.equal(read("9876543210", "91"), "+91 98765 43210");
  assert.equal(read("+91 98765 43210"), "+91 98765 43210");
  assert.equal(read("+44 (0)20 7946 0958"), "+44 20 7946 0958", "its own country code counts, not the dropdown's");
  assert.equal(read("+442079460958", "other"), "+442079460958");
});

test("a number that does not fit is refused with the reason; nothing is filled in or cut off", () => {
  for (const s of ["617555", "61755501234", "0175550123", "6170550123", "(555) 010-0000", "617 555 0123 ext 5", "call me", "617/555/0123"]) assert.equal(read(s), "us", s);
  assert.equal(read("13800138000"), "looks_cn", "+1 is chosen: said, not switched");
  assert.equal(read("16175550123"), "either", "eleven digits in a row could be either: the user says which");
  assert.equal(read("13812345678"), "either", "without the 1 it is a US number too");
  for (const s of ["12800138000", "1380013800", "010 1234 5678"]) assert.equal(read(s, "86"), "cn", s);
  assert.equal(read("12345", "91"), "in");
  for (const s of ["2079460958", "+4412", "+4420794609581234"]) assert.equal(read(s, "other"), "other", s);
  assert.deepEqual([codeIn("+86 138"), codeIn("0091 98"), codeIn("+44 20"), codeIn("617")], ["86", "91", "other", null]);
});

test("a number on file: fine, one click away, or the user's to correct", () => {
  assert.deepEqual(phoneOnFile("+1 617 555 0123"), { state: "ok" });
  assert.deepEqual(phoneOnFile(""), { state: "ok" }, "it may be empty");
  assert.deepEqual(phoneOnFile("(617) 555-0123"), { state: "fix", value: "+1 617 555 0123" });
  assert.deepEqual(phoneOnFile("13800138000"), { state: "fix", value: "+86 138 0013 8000" });
  assert.deepEqual(phoneOnFile("16175550123"), { state: "bad", why: "either" }, "no guess between two countries");
  assert.deepEqual(phoneOnFile("617555"), { state: "bad", why: "us" });
});

test("the box beside the dropdown: the number without its code; the value itself is untouched", () => {
  assert.equal(shownPhone("+1 617 555 0123", "1"), "617 555 0123");
  assert.equal(shownPhone("+86 138 0013 8000", "86"), "138 0013 8000");
  assert.equal(shownPhone("+91 98765 43210", "91"), "98765 43210");
  for (const [v, code] of [["+44 20 7946 0958", "other"], ["+1 617 555 0123", "other"], ["+16175550123", "1"], ["(617) 555-0123", "1"], ["+1 617 55", "1"], ["+86 138 0013 8000", "1"]])
    assert.equal(shownPhone(v, code), v, v);
  assert.deepEqual(bothWays("16175550123"), [{ code: "1", value: "+1 617 555 0123" }, { code: "86", value: "+86 161 7555 0123" }]);
  assert.equal(read("0016175550123"), "+1 617 555 0123");
});

test("the header: phone_invalid for a new number that does not fit; the one on file blocks no other change", () => {
  const h = { name: "Lin Zhou", email: "lin@example.edu", phone: "617555" };
  assert.equal(headerProblem(h), "phone_invalid");
  assert.equal(headerProblem(h, "617555"), null, "as it is on file");
  assert.equal(headerProblem({ ...h, phone: "61755" }, "617555"), "phone_invalid", "changed to another bad one");
  assert.equal(headerProblem({ ...h, phone: "" }), null);
  assert.equal(headerProblem({ ...h, phone: "六一七" }), "phone_invalid");
});
