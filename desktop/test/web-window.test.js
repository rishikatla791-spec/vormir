/* node --test desktop/test: Vormir's browser says what it really is, and "Sign in with ..." windows work in it. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { popupTitle, popupWindow } = require("../web-window");

let electron = null;
try { electron = require("electron"); } catch (err) { /* not installed here, as in CI: skipped */ }
const ready = typeof electron === "string";
let out = null;

test("the real panel, on a pretended site with a sign-in", { skip: !ready && "Electron isn't installed" }, async (t) => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const said = await new Promise((ok) => execFile(electron, [path.join(__dirname, "web-window.page.js")], { env, timeout: 60000, windowsHide: true }, (err, stdout, stderr) => ok(`${stdout}\n${err ? `${err.message}\n${stderr}` : ""}`)));
  const line = /^RESULT (.+)$/m.exec(said);
  assert.ok(line, said.slice(-1500));
  out = JSON.parse(line[1]);
  assert.equal(out.error, undefined);
  await t.test("it names itself and the engine it has, the same everywhere", () => {
    assert.match(out.page.ua, /^Mozilla\/5\.0 \(.+\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Vormir\/[\d.]+ Chrome\/[\d.]+ Safari\/537\.36$/);
    assert.equal(/Chrome\/(\d+)/.exec(out.page.ua)[1], out.page.engine);
    assert.deepEqual([...new Set(out.agents)], [out.page.ua], "pages and pop-ups, from the first request on");
  });
  await t.test("WhatsApp, which takes only names it knows, is told the engine alone; the next site isn't", () => {
    const engine = out.page.ua.replace(/ Vormir\/[\d.]+/, "");
    assert.deepEqual([out.whatsapp, out.after, out.byLink, out.byForward], [engine, out.page.ua, true, true]);
  });
  for (const how of ["small", "blankFirst"]) {
    await t.test(`a sign-in window (${how}) opens, reports back and closes`, () => {
      const it = out[how];
      assert.match(it.title, /^localhost:\d+ \u2014 Sign in - Accounts$/, "whose page it is comes first");
      assert.deepEqual({ ...it, title: "" }, { opened: true, title: "", panel: true, node: "undefined", same: true, signedIn: true, closed: true, atOnce: false });
    });
  }
  await t.test("a page can't hide whose window it is, cover the screen or refuse to close", () => {
    assert.match(out.bad.title, /^127\.0\.0\.1:\d+ \u2014 Vormir: your password$/);
    assert.deepEqual({ ...out.bad, title: "" }, { title: "", top: false, modal: false, kiosk: false, full: false, closable: true, opacity: 1, framed: true, small: true, over: true, stays: true, node: "undefined", camera: "denied", closed: true });
  });
  await t.test("not many at once, and none from a page the user doesn't have in front of them", () => {
    assert.equal(out.many, 3);
    assert.deepEqual([out.otherTab, out.otherApp], [false, false]);
    assert.equal(out.mine, "", "nor does it change the page of the tab in front");
    assert.deepEqual(out.unseen, { opened: false, windows: 0, went: true });
  });
});

test("the title says whose page it is, whatever the page calls itself", () => {
  assert.equal(popupTitle("https://accounts.google.com/x", "Sign in"), "accounts.google.com \u2014 Sign in");
  assert.equal(popupTitle("https://accounts.google.com@evil.example/", "Google"), "evil.example \u2014 Google");
  assert.equal(popupTitle("about:blank", "Vormir", "https://evil.example/"), "evil.example \u2014 Vormir");
  assert.match(popupTitle(`https://accounts.google.com.${"a".repeat(50)}.evil.example/`), /^\u2026.*\.evil\.example$/);
  assert.equal(popupTitle("", ""), "unknown page");
});

test("a page may ask for a size, within reason, and for nothing else", () => {
  const around = { x: 100, y: 100, width: 1000, height: 800 };
  const ok = popupWindow("popup,width=500, height=600,left=10,top=10", around);
  assert.deepEqual([ok.width, ok.height, ok.x, ok.y], [500, 600, 350, 200]);
  const bad = popupWindow("width=1,height=99999,show=0,frame=0", around);
  assert.deepEqual([bad.width, bad.height, bad.show, bad.frame, bad.y], [460, 760, true, true, 120]);
});
