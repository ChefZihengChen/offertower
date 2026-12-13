// The browser extension's fill check (extension/fill.js), run outside a browser: a phone box that reformats the number it
// is given must still count as filled, and a text box that changed the value must not.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const source = fs.readFileSync(path.join(root, "extension", "fill.js"), "utf8");

class HTMLInputElement {
  constructor({ type = "text", id = "", name = "", format = (v) => v, delay = 0 } = {}) {
    Object.assign(this, { type, id, name, format, delay, _v: "" });
  }
  get value() { return this._v; }
  set value(v) {
    // like a phone widget: the raw text lands first, the formatted text a moment later
    this._v = v;
    if (this.delay) setTimeout(() => { this._v = this.format(v); }, this.delay);
    else this._v = this.format(v);
  }
  getAttribute(n) { return n === "autocomplete" && this.type === "tel" ? "tel" : null; }
  focus() {}
  blur() {}
  dispatchEvent() { return true; }
}
class HTMLTextAreaElement extends HTMLInputElement {}
class HTMLSelectElement extends HTMLInputElement {}

function load() {
  const ctx = { setTimeout, HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement, Event: class { constructor(t) { this.type = t; } } };
  ctx.globalThis = ctx;
  vm.runInNewContext(source, ctx);
  return ctx.__jh;
}

const usFormat = (v) => {
  const d = v.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : v;
};

test("a phone number the page reformats counts as filled", async () => {
  const J = load();
  for (const typed of ["555-123-4567", "+1 555 123 4567", "5551234567", "(555) 123-4567"]) {
    assert.equal(await J.setText(new HTMLInputElement({ type: "tel", id: "phone", format: usFormat }), typed), true, typed);
    assert.equal(await J.setText(new HTMLInputElement({ type: "tel", id: "phone", format: usFormat, delay: 60 }), typed), true, `${typed} (late)`);
  }
  // the widget drops the country code its dropdown shows
  const dropsCode = (v) => v.replace(/^\+1\s*/, "");
  assert.equal(await J.setText(new HTMLInputElement({ id: "phone", format: dropsCode }), "+1 555-123-4567"), true);
});

test("a changed or emptied value is still reported as not filled", async () => {
  const J = load();
  assert.equal(await J.setText(new HTMLInputElement({ type: "tel", id: "phone", format: () => "" }), "555-123-4567"), false);
  assert.equal(await J.setText(new HTMLInputElement({ type: "tel", id: "phone", format: (v) => v.slice(0, 5) }), "555-123-4567"), false);
  assert.equal(await J.setText(new HTMLInputElement({ id: "first_name", format: (v) => v.slice(0, 3) }), "Alexandra"), false);
  // digits are compared only for phone boxes
  assert.equal(J.sameValue(new HTMLInputElement({ id: "zip" }), "(555) 123-4567", "5551234567"), false);
  assert.equal(J.sameValue(new HTMLInputElement({ type: "tel" }), "(555) 123-4567", "+1 555 123 4567"), true);
  assert.equal(J.sameValue(new HTMLInputElement({ type: "tel" }), "(555) 123-4567", "+44 20 5551 2345"), false);
});

test("an answer that starts more than one option picks none", () => {
  const J = load();
  const pick = (opts, want) => J.best(opts, want, (x) => x);
  assert.equal(pick(["Yes", "No"], "Yes"), "Yes");
  assert.equal(pick(["Yes, I am authorized", "No"], "Yes"), "Yes, I am authorized");
  assert.equal(pick(["Yes, I will require sponsorship", "Yes, I am authorized to work", "No"], "Yes"), null);
  // an exact option still wins over others that start the same way
  assert.equal(pick(["Yes", "Yes, later"], "Yes"), "Yes");
  assert.equal(pick(["New York, NY", "New York Mills, MN"], "New York"), null);
});
