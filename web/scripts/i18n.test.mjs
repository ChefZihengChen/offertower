// The interface language before the user picks one: it follows the browser (lib/i18n.ts). Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { localeFromAcceptLanguage as pick } from "../src/lib/i18n.ts";

test("the browser's first choice between Chinese and English decides", () => {
  assert.equal(pick("zh-CN,zh;q=0.9,en;q=0.8"), "zh");
  assert.equal(pick("en-US,en;q=0.9"), "en");
  assert.equal(pick("en-US,en;q=0.9,zh-CN;q=0.8"), "en");   // an English browser that also lists Chinese
  assert.equal(pick("zh-TW"), "zh");
  assert.equal(pick("ZH-hk,en;q=0.5"), "zh");
  assert.equal(pick("fr-FR,zh;q=0.9,en;q=0.8"), "zh");       // French first, then Chinese before English
  assert.equal(pick("zh_CN,en;q=0.5"), "zh");                 // the underscore spelling some clients send
});

test("preference weights win over the order they are written in", () => {
  assert.equal(pick("en;q=0.5,zh-CN;q=0.9"), "zh");
  assert.equal(pick("zh;q=0,en;q=0.1"), "en");                // q=0 means "not this one"
});

test("a browser that asks for neither, or for nothing, gets English", () => {
  for (const h of ["ko-KR,ko;q=0.9", "hi-IN", "es", "*", "", null, undefined, "garbage;;;"]) assert.equal(pick(h), "en", String(h));
});
