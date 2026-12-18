// The apply authorization (lib/apply-auth.ts): the one reader, the old apply_style as a fallback, and nothing ever guessed upward.
import assert from "node:assert/strict";
import test from "node:test";
const apply = await import("../src/lib/apply-auth.ts");
const { applyAuth, isApplyAuth, APPLY_AUTH_VALUES } = apply;

test("only fill and materials exist", () => {
  assert.deepEqual([...APPLY_AUTH_VALUES], ["fill", "materials"]);
  for (const v of ["fill", "materials"]) assert.ok(isApplyAuth(v));
  for (const v of ["submit", "all", "FILL", "", null, undefined, 1, ["fill"], {}]) assert.ok(!isApplyAuth(v), String(v));
});

test("nothing saved counts as fill; the old apply_style is migrated", () => {
  for (const o of [null, undefined, {}, "x", 7, [], { apply_style: null }, { apply_style: "" }]) assert.equal(applyAuth(o), "fill", JSON.stringify(o));
  assert.equal(applyAuth({ apply_style: "fast" }), "fill");
  assert.equal(applyAuth({ apply_style: "hands_off" }), "fill");
  assert.equal(applyAuth({ apply_style: "careful" }), "materials");
});

test("a saved apply_auth wins over the old apply_style", () => {
  assert.equal(applyAuth({ apply_auth: "fill", apply_style: "careful" }), "fill");
  assert.equal(applyAuth({ apply_auth: "materials", apply_style: "fast" }), "materials");
  assert.equal(applyAuth({ apply_auth: "materials", apply_style: "hands_off" }), "materials");
});

test("chosen: a valid apply_auth, or a valid older apply_style, counts as the user's own choice", () => {
  const { applyAuthChosen } = apply;
  for (const o of [null, {}, { apply_style: "" }, { apply_style: "reckless" }, { apply_auth: "submit" }, { apply_auth: "" }, { apply_auth: "submit", apply_style: "fast" }])
    assert.equal(applyAuthChosen(o), false, JSON.stringify(o));
  for (const o of [{ apply_auth: "fill" }, { apply_auth: "materials" }, { apply_style: "fast" }, { apply_style: "careful" }, { apply_style: "hands_off" }])
    assert.equal(applyAuthChosen(o), true, JSON.stringify(o));
});

test("an unknown value is never read as a higher level", () => {
  for (const v of ["submit", "all", "auto", "FILL", "full", 1, true, ["fill"], {}, ""]) {
    assert.equal(applyAuth({ apply_auth: v }), "materials", JSON.stringify(v));
    assert.equal(applyAuth({ apply_auth: v, apply_style: "fast" }), "materials", `with fast beside it: ${JSON.stringify(v)}`);
  }
  assert.equal(applyAuth({ apply_style: "submit" }), "materials");
  assert.equal(applyAuth({ apply_style: "reckless" }), "materials");
});
