/* node --test desktop/test: waPage() (desk-whatsapp-web.js) in a real page built like WhatsApp Web, in an Electron window
   that is never shown: it reads the open chat, types only into its own boxes, opens only the row it was told, and
   presses Send only when the chat and the words are still the ones checked. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFile } = require("node:child_process");

let electron = null;
try { electron = require("electron"); } catch (err) { /* not installed here, as in CI: skipped */ }
const ready = typeof electron === "string";

test("WhatsApp Web's page: read, search, open, type and Send, each only where it should", { skip: !ready && "Electron isn't installed" }, async () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const said = await new Promise((ok) => execFile(electron, [path.join(__dirname, "desk-whatsapp-web.page.js")], { env, timeout: 60000, windowsHide: true, maxBuffer: 4e6 }, (err, stdout, stderr) => ok(`${stdout}\n${stderr}\n${err ? err.message : ""}`)));
  const line = /^RESULT (.+)$/m.exec(said);
  assert.ok(line, said.slice(-2000));
  const did = JSON.parse(line[1]);
  assert.equal(did.error, undefined, did.error);
  assert.deepEqual(did.state, { signed: true, qr: false, elsewhere: false });
  assert.deepEqual([did.before.open, did.before.messages], [false, []]);
  assert.equal(did.typed, "sainaath");
  assert.deepEqual(did.rows.map((r) => [r.texts[0], r.titled]), [["Chats", false], ["Sainaath 📚", true]]);
  assert.equal(did.wrongOpen, false);                                   // that row has another name now
  assert.equal(did.open, true);
  assert.deepEqual([did.chat.open, did.chat.own, did.chat.to], [true, false, "Sainaath 📚"]);
  assert.deepEqual(did.chat.messages.slice(0, 2).map((m) => [m.from, m.time, m.day, m.text, m.media]), [["Sainaath 📚", "12:50", "23/12/2026", "hi ra 👋", false], ["You", "12:51", "23/12/2026", "hello", false]]);
  assert.equal(did.draft, "kya scene ra");
  assert.equal(did.changed, "changed");                                 // another chat: not pressed
  assert.equal(did.otherWords, "changed");                              // other words: not pressed
  assert.equal(did.sent, "pressed");
  assert.deepEqual(did.after.messages.filter((m) => m.from === "You").map((m) => m.text), ["hello", "kya scene ra"]);
  assert.equal(did.after.draft, "");
  const pic = did.after.messages.find((m) => m.media);
  assert.ok(pic && pic.time === "12:52" && pic.from === "Sainaath 📚", JSON.stringify(did.after.messages));
  assert.ok(did.picture > 100, `a picture is taken as JPEG (${did.picture})`);
  assert.equal(did.cleared, "");
  assert.equal(did.own, true);
  assert.equal(did.clicked, "Vishnu Kumar");                           // a real click reaches a window that is never shown
  // How the page is built: kinds and counts only, no words of it.
  assert.equal(did.shapeBefore.main, true);
  assert.ok(did.shapeBefore.headerDirAuto >= 1 && did.shapeBefore.messages >= 4 && did.shapeBefore.footerBox, JSON.stringify(did.shapeBefore));
  assert.doesNotMatch(JSON.stringify(did.shapeBefore), /Sainaath|hi ra|kya/);
});
