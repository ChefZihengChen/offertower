#!/usr/bin/env node
// Packs the browser extension into a zip a person can download, unzip and load ("Load unpacked" in chrome://extensions),
// named with the extension's version: dist/open-jobhunt-extension-v<version>.zip. Node's own modules only.
//
//   node tools/pack-extension.mjs                 pack the version in extension/manifest.json
//   node tools/pack-extension.mjs --bump patch    raise the version first (patch, minor or major), then pack
//   node tools/pack-extension.mjs --out <dir>     write the zip somewhere else
//
// Before packing it checks the extension: the manifest reads, every __MSG_name__ it uses is in the default language,
// and every language has the same messages as English. The zip is the same bytes for the same files (fixed dates).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A zip of [name, bytes] entries, deflated, every file dated 2000-01-01 so the same files give the same zip. */
export function zip(entries) {
  const DATE = (20 << 9) | (1 << 5) | 1, TIME = 0;
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt16LE(TIME, 10); head.writeUInt16LE(DATE, 12); head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(nameBuf.length, 26);
    locals.push(head, nameBuf, packed);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(8, 10); cen.writeUInt16LE(TIME, 12); cen.writeUInt16LE(DATE, 14); cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(packed.length, 20); cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    centrals.push(cen, nameBuf);
    offset += head.length + nameBuf.length + packed.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

/** Problems with the extension folder that would make Chrome refuse it or show a message key. [] when none. */
export function check(dir) {
  const problems = [];
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")); } catch (e) { return [`manifest.json: ${e.message}`]; }
  if (!/^\d+(\.\d+){0,3}$/.test(manifest.version ?? "")) problems.push(`manifest version ${manifest.version} is not 1 to 4 numbers`);
  const locDir = path.join(dir, "_locales");
  const langs = fs.existsSync(locDir) ? fs.readdirSync(locDir) : [];
  const msgs = Object.fromEntries(langs.map((l) => [l, JSON.parse(fs.readFileSync(path.join(locDir, l, "messages.json"), "utf8"))]));
  const def = manifest.default_locale;
  if (!def || !msgs[def]) problems.push(`default_locale ${def} has no _locales/${def}/messages.json`);
  for (const [, key] of JSON.stringify(manifest).matchAll(/__MSG_(\w+)__/g)) if (!msgs[def]?.[key]) problems.push(`manifest uses ${key}, missing in ${def}`);
  const keys = Object.keys(msgs[def] ?? {}).sort().join(",");
  for (const l of langs) if (Object.keys(msgs[l]).sort().join(",") !== keys) problems.push(`_locales/${l} does not have the same messages as ${def}`);
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".js"))) {
    const src = fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), "utf8") : "";
    for (const [, key] of src.matchAll(/\bT\("(\w+)"/g)) if (!msgs[def]?.[key]) problems.push(`${f} uses ${key}, missing in ${def}`);
  }
  return problems;
}

/** Files that go into the zip: everything in the folder except dot files. */
export function filesOf(dir) {
  return fs.readdirSync(dir, { recursive: true }).map((f) => String(f).split(path.sep).join("/"))
    .filter((f) => !f.split("/").some((p) => p.startsWith(".")) && fs.statSync(path.join(dir, f)).isFile()).sort();
}

export function bump(version, part) {
  const v = version.split(".").map(Number);
  while (v.length < 3) v.push(0);
  if (part === "major") return `${v[0] + 1}.0.0`;
  if (part === "minor") return `${v[0]}.${v[1] + 1}.0`;
  if (part === "patch") return `${v[0]}.${v[1]}.${v[2] + 1}`;
  throw new Error(`--bump takes patch, minor or major, not ${part}`);
}

export function pack({ dir = path.join(ROOT, "extension"), out = path.join(ROOT, "dist"), bumpPart = null } = {}) {
  const mfile = path.join(dir, "manifest.json");
  if (bumpPart) {
    const text = fs.readFileSync(mfile, "utf8");
    const m = JSON.parse(text);
    fs.writeFileSync(mfile, text.replace(`"version": "${m.version}"`, `"version": "${bump(m.version, bumpPart)}"`));
  }
  const problems = check(dir);
  if (problems.length) throw new Error(problems.join("\n"));
  const { version } = JSON.parse(fs.readFileSync(mfile, "utf8"));
  const files = filesOf(dir);
  const data = zip(files.map((f) => [f, fs.readFileSync(path.join(dir, f))]));
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, `open-jobhunt-extension-v${version}.zip`);
  fs.writeFileSync(file, data);
  return { file, version, files, sha256: crypto.createHash("sha256").update(data).digest("hex") };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
  try {
    const r = pack({ out: arg("--out") ? path.resolve(arg("--out")) : undefined, bumpPart: arg("--bump") });
    console.log(`version ${r.version}: ${path.relative(process.cwd(), r.file)} (${r.files.length} files)\nsha256 ${r.sha256}`);
  } catch (e) {
    console.error(String(e.message || e));
    process.exit(1);
  }
}
