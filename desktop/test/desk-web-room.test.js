/* node --test desktop/test: a page of Vormir's browser can be seen and worked on while nobody can see the panel. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFile } = require("node:child_process");

let electron = null;
try { electron = require("electron"); } catch (err) { /* not installed here, as in CI: skipped */ }
const ready = typeof electron === "string";

test("a page has a size, a picture and its editors, whether the panel is open, closed or minimised", { skip: !ready && "Electron isn't installed" }, async () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const said = await new Promise((ok) => execFile(electron, [path.join(__dirname, "desk-web-room.page.js")], { env, timeout: 60000, windowsHide: true }, (err, stdout, stderr) => ok(`${stdout}\n${err ? `${err.message}\n${stderr}` : ""}`)));
  const line = /^RESULT (.+)$/m.exec(said);
  assert.ok(line, `the app ends when its window is closed: ${said.slice(-1500)}`);
  const did = JSON.parse(line[1]);
  assert.equal(did.error, undefined);
  const red = [255, 0, 0], green = [0, 255, 0], blue = [0, 0, 255];
  const want = { neverOpened: [red, false], shown: [red, true], minimised: [blue, false], restored: [blue, true], maximisedThenMinimised: [blue, false], closed: [green, false], otherTab: [red, false], tabClosed: [green, false] };
  for (const [name, [dot, inPanel]] of Object.entries(want)) {
    const it = did[name];
    assert.ok(it, `${name}: ${JSON.stringify(did)}`);
    assert.deepEqual(it.dot, dot, `${name}: the picture shows the page as it is now (${did[`${name}Error`] || JSON.stringify(it)})`);
    assert.match(it.code, new RegExp(`holds 1 line:\\n${name}`), `${name}: its editor can be written in`);
    assert.equal(it.inPanel, inPanel, `${name}: in the panel`);
    assert.deepEqual(it.page, inPanel ? [600, 500] : [1280, 800], `${name}: its size`);
  }
  assert.deepEqual(did.backMaximised, { inPanel: true, max: true }, "back from the taskbar to a maximised window, the panel shows its page");
  assert.deepEqual(did.twoAtOnce, [true, true]);
});
