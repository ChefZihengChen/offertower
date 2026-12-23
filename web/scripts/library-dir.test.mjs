// The job library's direction box (app/library/dir-suggest.ts): what is typed, in Chinese or English or a short form, finds the
// directions it means. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";

const { dirSuggestions, DIR_KEYS } = await import("../src/app/library/dir-suggest.ts");

test("nothing typed: every direction but 'other'", () => {
  assert.deepEqual(dirSuggestions(""), DIR_KEYS);
  assert.ok(!DIR_KEYS.includes("other"));
});

test("the beginning of a name, in Chinese or English, comes first", () => {
  assert.equal(dirSuggestions("数据")[0], "data_analytics");
  assert.ok(dirSuggestions("数据").includes("data_science_ml"));
  assert.equal(dirSuggestions("soft")[0], "software_engineering");
  assert.equal(dirSuggestions("Product")[0], "product_management");
  assert.equal(dirSuggestions("产品")[0], "product_management");
  assert.ok(dirSuggestions("会计").includes("finance_accounting"));
  assert.ok(dirSuggestions("science").includes("data_science_ml"), "a word inside the name");
});

test("common short forms find their direction; nonsense finds none", () => {
  for (const [typed, key] of [["swe", "software_engineering"], ["ML", "data_science_ml"], ["pm", "product_management"], ["hr", "people_hr"], ["前端", "software_engineering"], ["ux", "design"], ["供应链", "supply_chain_logistics"]])
    assert.ok(dirSuggestions(typed).includes(key), `${typed} -> ${key}`);
  assert.deepEqual(dirSuggestions("zzqx"), []);
});
