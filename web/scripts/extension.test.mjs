// The browser extension's background (extension/background.js), run with a stand-in for Chrome's API: who may hand it a
// pack, what a hiring system's page gets back, and where the "next one" link may lead. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const SRC = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "extension", "background.js"), "utf8");

function load() {
  const store = {};
  let listener = null;
  const posted = [];
  const chrome = {
    storage: { session: {
      get: async (k) => (k === null ? { ...store } : { [k]: store[k] }),
      set: async (o) => { Object.assign(store, structuredClone(o)); },
      remove: async (ks) => { for (const k of ks) delete store[k]; },
    } },
    // the background also listens to tabs (for a batch); these tests open none
    tabs: { onRemoved: { addListener() {} }, onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
    runtime: { onMessage: { addListener: (f) => { listener = f; } }, getManifest: () => ({ version: "test" }) },
  };
  const fetch = async (url, init) => { posted.push({ url, body: JSON.parse(init.body) }); return { ok: true }; };
  vm.runInNewContext(SRC, { chrome, fetch, URL, Date, console });
  const send = (m, url) => new Promise((ok) => { listener(m, { url }, ok); });
  return { send, store, posted };
}

const APP = "http://127.0.0.1:3000/apply/7";
const ATS = "https://jobs.lever.co/acme/123";
const pack = (extra = {}) => ({ key: "lever:acme:123", token: "t0k", pdf: "JVBERi0=", questions: [{ id: "email", value: "me@example.com" }],
  next_url: "http://127.0.0.1:3000/apply/next?from=7", ...extra });

test("only the local app's page can hand over a pack; another site cannot", async () => {
  const x = load();
  assert.deepEqual(await x.send({ type: "handoff", payload: pack() }, "https://evil.example.com/apply/7"), null);
  assert.equal(Object.keys(x.store).length, 0);
  assert.equal((await x.send({ type: "handoff", payload: pack() }, APP)).ok, true);
  assert.equal(x.store["job:lever:acme:123"].site, "http://127.0.0.1:3000");
});

test("the next-one link must lead back to the same local app, never elsewhere or to javascript:", async () => {
  for (const bad of ["javascript:alert(1)", "https://evil.example.com/", "http://127.0.0.1:3001/apply"]) {
    const x = load();
    await x.send({ type: "handoff", payload: pack({ next_url: bad }) }, APP);
    assert.equal(x.store["job:lever:acme:123"].next_url, null, bad);
  }
});

test("the last pack gives a confirmation page only the key and the next link, never answers, resume or token", async () => {
  const x = load();
  await x.send({ type: "handoff", payload: pack() }, APP);
  await x.send({ type: "filled", key: "lever:acme:123", data: { filled: 3 } }, ATS);
  const last = await x.send({ type: "last" }, "https://jobs.lever.co/other/999/thanks");
  assert.deepEqual(Object.keys(last).sort(), ["applied", "key", "next_url"]);
  assert.equal(JSON.stringify(last).includes("t0k"), false);
  // a page that is not a hiring system's gets nothing at all
  assert.equal(await x.send({ type: "get", key: "lever:acme:123" }, "https://evil.example.com/"), null);
  // results go only to the app that handed the pack over, with its token
  assert.ok(x.posted.every((p) => p.url.startsWith("http://127.0.0.1:3000/api/ext/") && p.body.token === "t0k"));
});
