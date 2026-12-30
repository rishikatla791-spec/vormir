/* node --test desktop/test: seeing a page's pictures whole, scrolling the box that is meant, and pressing a line of a list,
   on real pages in an Electron window that is never shown. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFile } = require("node:child_process");

let electron = null;
try { electron = require("electron"); } catch (err) { /* not installed here, as in CI: skipped */ }

test("a task that shows a picture", { skip: typeof electron !== "string" && "Electron isn't installed" }, async (t) => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const said = await new Promise((ok) => execFile(electron, [path.join(__dirname, "web-see.page.js")], { env, timeout: 60000, windowsHide: true, maxBuffer: 4e6 }, (err, stdout, stderr) => ok(`${stdout}\n${err ? `${err.message}\n${stderr}` : ""}`)));
  const line = /^RESULT (.+)$/m.exec(said);
  assert.ok(line, said.slice(-1500));
  const did = JSON.parse(line[1]);
  assert.equal(did.error, undefined);
  for (const where of ["same", "foreignPicture", "otherSite"]) {
    await t.test(`the picture comes whole, though its box shows a corner of it (${where})`, () => {
      assert.equal(did[where].failed, null, did[where].failed);
      assert.match(did[where].done[0], /"Aligning the text" whole, 1400 by 500/);
      for (const p of did[where].pictures) assert.deepEqual(p, { width: 1400, height: 500, first: "red", last: "blue" });
      assert.equal(did[where].pictures.length, 2, "every picture of a call is sent back");
    });
  }
  await t.test("a page that calls another address its picture gets nothing of it", () => {
    assert.match(did.liar[0], /couldn't be read by itself/);
    assert.deepEqual(did.liar[1], []);
    assert.deepEqual(did.honest[0].pictures, [{ width: 1400, height: 500, first: "red", last: "blue" }], "another site's picture is still seen");
    assert.deepEqual(did.honest[1], []);
  });
  await t.test("slides that snap, a frame that can't scroll, and a name in an older alphabet", () => {
    assert.match(did.oldName, /caf%E9\.png" whole, 1400 by 500/);
    assert.match(did.snap[0].done[0], /Scrolled right/); assert.equal(did.snap[1], 400);
    assert.match(did.around[0].done[0], /Scrolled down by 150/); assert.equal(did.around[1], 150);
  });
  await t.test("reading says that there is a picture words leave out", () => {
    for (const text of [did.read, did.pageRead]) assert.match(text, /"Aligning the text", 1400 by 500, only partly in sight/);
    assert.match(did.none.failed, /no picture on this page/);
  });
  await t.test("pixels and thousandths of the page's picture are the same places", () => {
    assert.deepEqual([did.look.pictures[0].width, did.look.pictures[0].height], [1000, 1000]);
    assert.equal(Math.max(did.shot.width, did.shot.height), 1000);
    assert.ok(Math.abs(did.shot.width / did.shot.height - did.shot.w / did.shot.h) < 0.01, "not stretched");
    assert.equal(did.look.pictures[0].last, "128,128,128");
  });
  await t.test("scrolling goes the way that was asked, in the box that was meant", () => {
    assert.equal(did.right[1], 300);
    assert.match(did.right[0].done[0], /Scrolled right by 300, now at 300 of 11\d\d/);
    assert.equal(did.left[1], 200);
    assert.equal(did.side[1], 400, "twice, from one picture");
    assert.match(did.plain[0].done[0], /Scrolled right by 600/, "without a place: the box that can");
    assert.match(did.nowhere.done[0], /Didn't scroll: nothing there goes further left/);
    assert.match(did.wrongWay, /up, down, left, right/);
    assert.match(did.tool.did, /Scrolled up by 400/);
    assert.match(did.foreign.done[0], /Scrolled right by 300/, "a frame of another site too");
    assert.equal(did.foreignAt, 300);
  });
  await t.test("a place in a box that was scrolled is refused, but not for a pixel", () => {
    assert.match(did.stale, /was scrolled since the last picture.*from \d+, 0 to \d+, 0/);
    assert.equal(did.settled.failed, null);
    assert.match(did.settled.done[0], /no button or link there/);
  });
  await t.test("a line of a list is pressed on its words, and code that names a file isn't the file", () => {
    assert.equal(did.press.failed, null, did.press.failed);
    assert.equal(did.log, "opened html;opened css;");
  });
});

test("a part's number may be given as id", { skip: typeof electron !== "string" && "Electron isn't installed" }, () => {
  const src = require("node:fs").readFileSync(path.join(__dirname, "..", "connectors.js"), "utf8");
  const namedId = new Function("TOOLS", `${/function namedId[\s\S]+?\n}/.exec(src)[0]}; return namedId;`)([{ name: "browser_click", inputSchema: { properties: { element_id: {} } } }, { name: "own", inputSchema: { properties: { id: {} } } }]);
  assert.deepEqual(namedId("browser_click", { id: "16" }), { id: "16", element_id: "16" });
  assert.deepEqual(namedId("browser_click", { id: "1", element_id: "2" }), { id: "1", element_id: "2" });
  assert.deepEqual(namedId("own", { id: "16" }), { id: "16" });
});
