// The writing lists in Settings (/settings#writing, docs/specs/写法要求_设计.md) and the new kinds of facts on the profile page, in a
// headless browser: change an item where it is (Enter saves, Esc puts it back), delete it with Undo in its place, the amber box when the
// user's AI changed the same item meanwhile, the defaults again with Undo, the summary beside the title; a paper shows under "论文发表"
// and a fact in a kind of the user's own keeps its name when it is changed on the page. Real dev server, own port, data folder and
// build folder; invented data only; nothing leaves this computer. Skipped when Playwright is not installed.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const WEB = path.join(import.meta.dirname, "..");
const OJ = path.join(WEB, "..", "oj.mjs");
let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

test("Settings › writing lists and the profile's new kinds of facts", { timeout: 400_000, skip: chromium ? false : "playwright is not installed" }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-writing-ui-"));
  t.after(() => fs.rmSync(DATA, { recursive: true, force: true }));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, env: { ...process.env, OJ_AUTO_REFRESH: "0", OJ_DATA_DIR: DATA, OJ_NEXT_DIST: ".next-test-writing-ui", PORT: String(port) }, stdio: "ignore",
  });
  t.after(() => server.kill("SIGTERM"));
  for (let i = 0; i < 150; i++) {
    if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break;
    await sleep(1000);
  }
  // what the user's AI does, through its own door
  const ai = (sub, body) => {
    const f = path.join(DATA, `ai-${Date.now()}.json`);
    fs.writeFileSync(f, JSON.stringify(body));
    const r = spawnSync(process.execPath, [OJ, "prefs", sub, f, "--json"], { env: { ...process.env, OJ_URL: base, OJ_DATA_DIR: DATA }, encoding: "utf8" });
    return JSON.parse(r.stdout || "{}");
  };

  const browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "--use-mock-keychain", "--password-store=basic"] });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "zh-CN" });
  await ctx.addCookies([{ name: "lang", value: "zh", url: base }]);
  const page = await ctx.newPage();
  await page.goto(`${base}/settings`, { waitUntil: "load" });
  await page.waitForTimeout(2000);
  // the first-use notice, read (it would cover the page)
  let read = 0;
  for (let i = 0; i < 10 && read !== 200; i++) {
    read = await page.evaluate(async () => (await fetch("/api/profile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ notice_read: true }) })).status);
    if (read !== 200) await sleep(1000);
  }
  assert.equal(read, 200);
  const api = (area) => page.evaluate(async (a) => (await (await fetch(`/api/writing?area=${a}`)).json()).lists[0], area);
  const summary = () => page.locator('[data-writing-summary="answers"]').innerText();

  // the AI adds one, with what the user said
  assert.equal(ai("add", { area: "answers", text: "why company 和 why role 各两三句就够。", said: "以后 why company 两三句就够了" }).ok, true);
  await page.goto(`${base}/settings?read=1#writing`, { waitUntil: "load" });   // a new page load (an address that only changes after # would not be)
  await page.waitForTimeout(3000);   // hydration
  const A = page.locator('[data-writing="answers"]');
  const defaults = (await api("answers")).defaults;
  assert.equal(await page.locator('[data-writing-summary="resume"]').innerText(), `默认 ${(await api("resume")).count} 条`);
  assert.match(await summary(), /^改过 · \d+ 条 · 你的 AI 今天改过$/);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll("#writing details[data-section]")].every((d) => d.open)), true, "#writing opens both");
  assert.match(await A.locator("[data-ai-today]").innerText(), /你的 AI 今天改过这张清单：加了 1 条/);
  const added = (await api("answers")).items.find((i) => i.by === "ai");
  assert.match(await A.locator(`[data-writing-item="${added.id}"]`).innerText(), /你的 AI 加的 · 今天/);
  assert.match(await A.locator(`[data-writing-item="${added.id}"] details`).innerText(), /你当时说的/);
  assert.equal(await A.locator("[data-writing-locked]").isVisible(), true, "the rules that cannot be changed are shown");

  // change one where it is: Enter saves, "已保存", the keyboard back on its Edit
  await A.locator('[data-text="a1"]').click();
  await A.locator('textarea[data-editor="a1"]').fill("why company 和 why role 各写一段话，每段不超过四句。");
  await A.locator('textarea[data-editor="a1"]').press("Enter");
  await A.locator('[data-writing-item="a1"] [data-saved]').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-edit")), "a1");
  assert.equal((await api("answers")).items[0].text, "why company 和 why role 各写一段话，每段不超过四句。");
  assert.match(await A.locator('[data-writing-item="a1"]').innerText(), /你改过 · 今天/);

  // Esc puts it back; too long is not saved and the box stays open
  await A.locator('[data-text="a3"]').click();
  await A.locator('textarea[data-editor="a3"]').fill("字".repeat(215));
  await A.locator('textarea[data-editor="a3"]').press("Enter");
  assert.match(await A.locator('[data-writing-item="a3"] [role=alert]').innerText(), /超过 200 字，没存。删掉 15 个字/);
  assert.equal(await A.locator('[data-writing-item="a3"] [data-count]').innerText(), "215 / 200");
  // Esc with words typed does not throw them away at once: it asks, the words stay; typing goes on and the question goes; a second Esc discards
  await A.locator('textarea[data-editor="a3"]').press("Escape");
  await A.locator('[data-writing-item="a3"] [data-discard]').waitFor();
  assert.equal(await A.locator('textarea[data-editor="a3"]').count(), 1, "still open");
  assert.equal((await A.locator('textarea[data-editor="a3"]').inputValue()).length, 215, "with what was typed");
  await A.locator('textarea[data-editor="a3"]').pressSequentially("字");
  assert.equal(await A.locator('[data-writing-item="a3"] [data-discard]').count(), 0, "typing goes on: the question is gone");
  await A.locator('textarea[data-editor="a3"]').press("Escape");
  await A.locator('[data-writing-item="a3"] [data-discard]').waitFor();
  await A.locator('textarea[data-editor="a3"]').press("Escape");
  assert.equal(await A.locator('textarea[data-editor="a3"]').count(), 0);
  assert.equal((await api("answers")).items.find((i) => i.id === "a3").is_default, true);
  // nothing changed: Esc closes at once, as before
  await A.locator('[data-text="a3"]').click();
  await A.locator('textarea[data-editor="a3"]').press("Escape");
  assert.equal(await A.locator('textarea[data-editor="a3"]').count(), 0);
  assert.equal(await A.locator('[data-writing-item="a3"] [data-discard]').count(), 0);

  // delete: a bar in its place with Undo (keyboard on it), the numbers stay; Undo puts it back where it was
  const before = (await api("answers")).items.map((i) => i.id);
  await A.locator('[data-del="a2"]').click();
  await A.locator('[data-writing-bar="a2"]').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-undo")), "a2");
  assert.match(await A.locator('[data-writing-bar="a2"]').innerText(), /删掉了：「/);
  assert.equal(await A.locator('[data-writing-item="a3"] > span').first().innerText(), "3", "the next item keeps its number while the bar is there");
  await A.locator('[data-undo="a2"]').click();
  await A.locator('[data-writing-item="a2"]').waitFor();
  assert.deepEqual((await api("answers")).items.map((i) => i.id), before);

  // add one: last, "你加的"
  await A.locator("[data-add]").click();
  await A.locator('textarea[data-editor="new"]').fill("开头不要写 I am writing to apply。");
  await A.locator('textarea[data-editor="new"]').press("Enter");
  await page.waitForTimeout(800);
  const mine = (await api("answers")).items.at(-1);
  assert.equal(mine.text, "开头不要写 I am writing to apply。");
  assert.match(await A.locator(`[data-writing-item="${mine.id}"]`).innerText(), /你加的 · 今天/);

  // the AI changes the item the user is changing: nothing is written over, the amber box lets the user choose
  await A.locator('[data-text="a1"]').click();
  await A.locator('textarea[data-editor="a1"]').fill("why company 一句话就够");
  const v = (await api("answers")).items[0].version;
  assert.equal(ai("edit", { area: "answers", id: "a1", version: v, text: "why company 和 why role 各两三句。", said: "why company 再短一点" }).ok, true);
  await A.locator('textarea[data-editor="a1"]').press("Enter");
  await A.locator('[data-conflict="changed"]').waitFor();
  assert.match(await A.locator('[data-conflict="changed"]').innerText(), /这条刚被你的 AI 改过.*你的修改还没存。[\s\S]*现在是：「why company 和 why role 各两三句。」/);
  assert.equal((await api("answers")).items[0].text, "why company 和 why role 各两三句。", "the AI's words were not written over");
  await A.locator('[data-conflict="changed"] button').first().click();   // 用我刚写的
  await A.locator('[data-writing-item="a1"] [data-saved]').waitFor();
  assert.equal((await api("answers")).items[0].text, "why company 一句话就够");

  // the defaults again, at once, with Undo above the list (keyboard on it); Undo brings the list back
  const count = (await api("answers")).count;
  await A.locator("[data-reset]").click();
  await A.locator("[data-reset-bar]").waitFor();
  assert.match(await A.locator("[data-reset-bar]").innerText(), new RegExp(`恢复成默认 ${defaults} 条了。你加的 2 条、改过的 1 条都去掉了。`));
  assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-undo-reset")), true);
  assert.match(await summary(), new RegExp(`^默认 ${defaults} 条`), "the summary follows at once");
  await A.locator("[data-undo-reset]").click();
  await page.waitForTimeout(800);
  assert.equal((await api("answers")).count, count);

  // the AI deletes one while the page is open: read again when the window comes back, "刚更新"
  const last = (await api("answers")).items.at(-1);
  assert.equal(ai("remove", { area: "answers", id: last.id, version: last.version, said: "最后那条不要了" }).ok, true);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(1000);
  assert.equal(await A.locator(`[data-writing-item="${last.id}"]`).count(), 0);
  assert.match(await A.locator("[data-ai-today]").innerText(), /^刚更新：你的 AI 今天改过这张清单：.*删了 1 条/);

  // an empty list: what it means and the way back
  const R = page.locator('[data-writing="resume"]');
  await page.evaluate(async () => {
    const l = (await (await fetch("/api/writing?area=resume")).json()).lists[0];
    for (const i of l.items) await fetch("/api/writing", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "remove", area: "resume", id: i.id, version: i.version }) });
  });
  await page.goto(`${base}/settings?again=1#resume-style`, { waitUntil: "load" });
  await page.waitForTimeout(2500);
  assert.match(await R.locator("[data-writing-empty]").innerText(), /简历写法是空的[\s\S]*恢复默认的 \d+ 条/);
  assert.equal(await page.locator('[data-writing-summary="resume"]').innerText(), "空的 · 只按不能改的几条写");
  await R.locator("[data-writing-empty] [data-reset]").click();
  await R.locator('[data-writing-item="r1"]').waitFor();

  // English: the words of the page are English (what the user or their AI wrote stays as written)
  const en = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "en-US" });
  await en.addCookies([{ name: "lang", value: "en", url: base }]);
  const pe = await en.newPage();
  await pe.goto(`${base}/settings#writing`, { waitUntil: "load" });
  await pe.waitForTimeout(2500);
  const words = await pe.evaluate(() => {
    const el = document.querySelector("#writing").cloneNode(true);
    for (const x of el.querySelectorAll("[data-writing-item] [data-text], [data-writing-item] details p")) x.remove();
    return el.innerText;
  });
  assert.doesNotMatch(words, /[一-鿿]/, "no Chinese on the English page but the user's own items");
  assert.match(await pe.locator('[data-writing-summary="resume"]').innerText(), /^Default · \d+$/);

  // a narrow window: nothing wider than the screen
  const narrow = await browser.newContext({ viewport: { width: 390, height: 900 }, locale: "zh-CN" });
  await narrow.addCookies([{ name: "lang", value: "zh", url: base }]);
  const pn = await narrow.newPage();
  await pn.goto(`${base}/settings#writing`, { waitUntil: "load" });
  await pn.waitForTimeout(2500);
  assert.equal(await pn.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  // the profile: a paper under "论文发表"; a fact in a kind of the user's own keeps its name when it is changed on the page
  const post = (b) => page.evaluate(async (x) => (await fetch("/api/facts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(x) })).json(), b);
  await post({ kind: "publication", org: "Journal of Example Studies", role: "Graph methods for sample networks", start: "2025-05", statement: "Second of three authors; ran the experiments on sample network data." });
  const cert = await post({ kind: "other", category: "证书", statement: "Example Data Analytics Certificate, 2024." });
  await page.goto(`${base}/profile#facts`, { waitUntil: "load" });
  await page.waitForTimeout(2500);
  assert.match(await page.locator('[data-fact-group="publication"]').innerText(), /论文发表[\s\S]*Journal of Example Studies/);
  assert.match(await page.locator('[data-fact-group="own:证书"]').innerText(), /证书（你起的）/);
  assert.equal(await page.locator("[data-writing-link] a").getAttribute("href"), "/settings#resume-style");
  const g = page.locator('[data-fact-group="own:证书"]');
  await g.getByRole("button", { name: "改" }).click();
  assert.equal(await g.locator("select").inputValue(), "own:证书");
  await g.locator("textarea").fill("Example Data Analytics Certificate, earned 2024.");
  await g.getByRole("button", { name: "保存" }).click();
  await page.waitForTimeout(1500);
  const facts = await page.evaluate(async () => (await fetch("/api/facts")).json());
  const kept = facts.find((f) => f.id === cert.id);
  assert.equal(kept.content.category, "证书", "the name stays with the fact");
  assert.equal(kept.content.statement, "Example Data Analytics Certificate, earned 2024.");

  // a new fact under a name of the user's own: an empty name is not saved
  await page.locator("#facts").getByRole("button", { name: "＋ 加一条事实" }).click();
  await page.locator("#facts form select").selectOption("__name");
  await page.locator("#facts form textarea").fill("Volunteer tutor at a community library, 2023.");
  await page.locator("#facts form").getByRole("button", { name: "保存" }).click();
  assert.match(await page.locator("#facts [role=alert]").first().innerText(), /写一个类别名称/);
  await page.locator("[data-category-name] input").fill("志愿者");
  await page.locator("#facts form").getByRole("button", { name: "保存" }).click();
  await page.locator('[data-fact-group="own:志愿者"]').waitFor();
  // a publication has one date: no end box
  await page.locator('[data-fact-group="publication"]').getByRole("button", { name: "改" }).click();
  assert.deepEqual(await page.locator("#facts form input").evaluateAll((els) => els.map((e) => e.placeholder)), ["期刊或会议", "论文题目", "YYYY-MM"]);
  // every box has a label the user can see (not only a placeholder that goes away once typed in)
  assert.match(await page.locator("#facts form").innerText(), /期刊或会议[\s\S]*论文题目[\s\S]*发表时间/);
  // and so does the main box, the sentence of the fact itself: its label is on the page, filled or not
  assert.match(await page.locator("#facts form").innerText(), /事实（一句话）/);
  assert.equal(await page.locator("#facts form").getByLabel("事实（一句话）").count(), 1);
});
