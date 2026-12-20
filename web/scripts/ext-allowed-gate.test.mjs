// api/ext/allowed is an outgoing door for the extension like the hand-over (api/cards/[id]/handoff): the guard's stop is checked first
// (ai_stopped / card_stopped: 403 with the code in the body), then the user's own authorization (fill_not_allowed: 403 with the code in the body).
// Source check: the order and the shared gate are what must not change (the real-server behaviour is in guard-flow and hands-off).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const read = (...p) => fs.readFileSync(path.join(import.meta.dirname, "..", "src", "app", "api", ...p), "utf8");

test("ext/allowed and the hand-over both ask the guard first, then the user's authorization", () => {
  for (const [name, src] of [["ext/allowed", read("ext", "allowed", "route.ts")], ["handoff", read("cards", "[id]", "handoff", "route.ts")]]) {
    const gate = src.indexOf("gateForExtension(");
    const auth = src.indexOf('applyAuth(p?.onboarding) !== "fill"');
    assert.ok(gate > 0, `${name} calls gateForExtension`);
    assert.ok(auth > gate, `${name}: the guard's stop comes before fill_not_allowed`);
    assert.match(src, /error: "fill_not_allowed", code: "fill_not_allowed"/, `${name}: fill_not_allowed carries its code`);
  }
  assert.match(read("ext", "allowed", "route.ts"), /gateForExtension\(`card:\$\{t\.cardId\}`, \{ token: body\?\.token \}\)/, "the card and the token's age are given to the gate");
});

test("the page's own question (card 0) and the warm-up at page load are answered while AI is stopped but never written to the AI log (user report: one line more at every refresh)", () => {
  const gate = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "lib", "guard", "index.ts"), "utf8");
  assert.match(gate, /if \(r && !o\.quiet && card !== 0\) \{/, "the log line needs a real job and a request that is not the warm-up");
  // only card 0 is quiet: any real job asked for (with ?warm or without) is a refused fill like any other and is written down (QA, 2026-12-19)
  const route = read("cards", "[id]", "handoff", "route.ts");
  assert.match(route, /gateForExtension\([^\n]*quiet: id === 0 \}/);
  // ?warm makes only card 0 quiet, and card 0's warm-up is answered 204 before the stop is even looked at (no 403 in the console while AI is stopped)
  assert.match(route, /id === 0 && new URL\(req\.url\)\.searchParams\.has\("warm"\)\) return new Response\(null, \{ status: 204/);
  assert.equal((route.match(/searchParams\.has\("warm"\)/g) ?? []).length, 1, "?warm no longer makes a real job's refusal quiet");
  assert.ok(route.indexOf('searchParams.has("warm")') < route.indexOf("gateForExtension("), "the warm-up is answered before the stop is checked");
  // one job paused is said as that in the log (card_stopped), not "stopped"
  assert.match(gate, /card_stopped" : "stopped";[\s\S]*note: why \}/);
});
