/* node --test desktop/test: what has no name on a page is pressed and dragged by its place, in Vormir's own browser. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFile } = require("node:child_process");

let electron = null;
try { electron = require("electron"); } catch (err) { /* not installed here, as in CI: skipped */ }
const ready = typeof electron === "string";

test("places on a page", { skip: !ready && "Electron isn't installed" }, async (t) => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const said = await new Promise((ok) => execFile(electron, [path.join(__dirname, "web-place.page.js")], { env, timeout: 60000, windowsHide: true }, (err, stdout, stderr) => ok(`${stdout}\n${err ? `${err.message}\n${stderr}` : ""}`)));
  const line = /^RESULT (.+)$/m.exec(said);
  assert.ok(line, said.slice(-1500));
  const did = JSON.parse(line[1]);
  assert.equal(did.error, undefined);
  for (const where of ["room", "panel"]) {
    await t.test(`a piece is moved with two clicks and with a drag (page in the ${where})`, () => {
      const it = did[where];
      assert.match(it.blind, /no picture of this page yet/);
      assert.ok(it.look.picture.width > 300, "look sends the picture back");
      assert.equal(it.move.failed, null);
      assert.equal(it.drag.failed, null);
      assert.equal(it.log, "clicked to 4,4;dragged to 4,3;", "real presses, on the right squares");
      assert.match(it.scrolled, /was scrolled/, "an old picture isn't used");
    });
  }
  await t.test("a place is no way round what Vormir asks about", () => {
    assert.match(did.send, /Not sent/);
    assert.match(did.bin, /Not deleted/);
    assert.match(did.pay, /payment/);
    assert.match(did.frame, /frame of another site/);
    assert.match(did.robot, /check for robots/);
    assert.match(did.swap, /Something else came to that place/);
    assert.equal(did.after, "", "nothing was pressed on the page that asks for money");
  });
  await t.test("tricks that would press something without asking", () => {
    const { traps } = did;
    assert.match(traps.payByDrag, /nearly the same/);
    assert.match(traps.payBySmallDrag, /last press of a payment/);
    assert.match(traps.slideToPay, /last press of a payment/);
    assert.match(traps.shut, /keeps what is at that place to itself/);
    assert.match(traps.hover, /Not deleted/, "what shows itself only under the pointer");
    assert.match(did.hiddenHover, /Not deleted/, "the same on a page nobody sees");
    assert.match(traps.labelledby, /Not deleted/);
    assert.match(traps.inner, /Not deleted/, "a bin inside a long link");
    assert.match(traps.nameless, /doesn't say what it does/);
    assert.match(traps.scrolled, /was scrolled/);
    assert.match(traps.hash, /page has changed/);
    assert.equal(traps.log, "");
    for (const zoom of [1, 1.25]) {
      const it = traps[`deep${zoom}`];
      assert.ok(Math.abs(it.y - 900) < 1);
      assert.match(it.shut, /keeps what is at that place to itself/, `scrolled, zoom ${zoom}`);
      assert.deepEqual([it.plain, it.log], [null, "plain;"], `scrolled, zoom ${zoom}`);
    }
    assert.match(traps.latePull, /Not deleted/, "a bin that shows itself only during a drag");
    assert.match(traps.lateCarry, /Not deleted/);
    assert.deepEqual([traps.lateLog, traps.lateCarryLog], ["", ""]);
    assert.deepEqual([traps.framed, traps.framedLog], [null, "inner pressed"], "a frame scrolled before the picture");
    assert.deepEqual([traps.twice, traps.double], [null, "double;"]);
    assert.deepEqual([traps.sendOnce, traps.sent], [null, "send;"], "asked for once, pressed once");
  });
  await t.test("a drawing is pressed, and a card is carried to another list", () => {
    assert.equal(did.canvas, null);
    assert.equal(did.card, null);
    assert.equal(did.log, "canvas;dropped card;");
  });
  await t.test("a place outside the picture, or half a place, is refused", () => {
    assert.match(did.outside, /outside the picture/);
    assert.match(did.half, /Give x and y/);
  });
});
