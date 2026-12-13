// tools/pack-extension.mjs: the zip holds every file of extension/ unchanged and is the same bytes each time; the
// checks catch a message missing in one language; versions bump as asked. Also: both languages have every message the
// extension's code asks for.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { bump, check, filesOf, pack } from "../../tools/pack-extension.mjs";

const EXT = path.join(import.meta.dirname, "..", "..", "extension");

/** The entries of a zip, read from its local headers: { name: bytes }. */
function unzip(buf) {
  const out = {};
  for (let o = 0; buf.readUInt32LE(o) === 0x04034b50;) {
    const size = buf.readUInt32LE(o + 18), n = buf.readUInt16LE(o + 26), extra = buf.readUInt16LE(o + 28);
    const name = buf.toString("utf8", o + 30, o + 30 + n);
    const start = o + 30 + n + extra;
    out[name] = buf.readUInt16LE(o + 8) === 8 ? zlib.inflateRawSync(buf.subarray(start, start + size)) : buf.subarray(start, start + size);
    o = start + size;
  }
  return out;
}

test("the extension as it is passes the checks; both languages have the same messages", () => {
  assert.deepEqual(check(EXT), []);
  const en = JSON.parse(fs.readFileSync(path.join(EXT, "_locales", "en", "messages.json"), "utf8"));
  const zh = JSON.parse(fs.readFileSync(path.join(EXT, "_locales", "zh_CN", "messages.json"), "utf8"));
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  for (const k of Object.keys(en)) assert.match(zh[k].message, /[一-鿿]|^[^a-z]*$/i, `zh_CN ${k} is in Chinese`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8")).name, "__MSG_extName__");
});

test("the zip holds every file unchanged, under the version's name, the same bytes each time", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "oj-pack-"));
  const a = pack({ out });
  const version = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8")).version;
  assert.equal(path.basename(a.file), `open-jobhunt-extension-v${version}.zip`);
  const files = unzip(fs.readFileSync(a.file));
  assert.deepEqual(Object.keys(files).sort(), filesOf(EXT));
  for (const f of ["manifest.json", "ats.js", "_locales/zh_CN/messages.json", "icons/128.png"]) {
    assert.ok(files[f], f);
    assert.ok(files[f].equals(fs.readFileSync(path.join(EXT, f))), f);
  }
  assert.equal(pack({ out }).sha256, a.sha256);
});

test("a message missing in one language, or a broken manifest, stops the pack", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oj-ext-"));
  fs.cpSync(EXT, dir, { recursive: true });
  const zhFile = path.join(dir, "_locales", "zh_CN", "messages.json");
  const zh = JSON.parse(fs.readFileSync(zhFile, "utf8"));
  delete zh.filledN;
  fs.writeFileSync(zhFile, JSON.stringify(zh));
  assert.ok(check(dir).some((p) => p.includes("zh_CN")));
  assert.throws(() => pack({ dir, out: dir }), /zh_CN/);
  fs.writeFileSync(path.join(dir, "manifest.json"), "{");
  assert.match(check(dir)[0], /manifest\.json/);
});

test("--bump raises the version", () => {
  assert.equal(bump("0.2.0", "patch"), "0.2.1");
  assert.equal(bump("0.2.7", "minor"), "0.3.0");
  assert.equal(bump("0.2", "major"), "1.0.0");
  assert.throws(() => bump("0.2.0", "huge"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oj-ext-"));
  fs.cpSync(EXT, dir, { recursive: true });
  const r = pack({ dir, out: dir, bumpPart: "minor" });
  assert.equal(r.version, bump(JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8")).version, "minor"));
});
