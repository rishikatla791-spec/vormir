/* A file goes to a site only by the user's own click on Vormir's card, whatever a page or Helios says. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Files } = require("../desk-files");
const { fileToGive } = require("../desk-upload");

function setup(answer = true) {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vx-up-"))), downloads = path.join(home, "Downloads");
  fs.mkdirSync(downloads); fs.writeFileSync(path.join(downloads, "field.jpg"), "PIXELS"); fs.writeFileSync(path.join(downloads, ".env"), "KEY=1");
  const cards = [], files = new Files({ places: { home, downloads }, trash: async () => {} });
  // The temp folder is in AppData, which Helios never reads: only that rule is put aside here.
  const secret = files._secret.bind(files); files._secret = (p) => secret(p.replace(home, "C:\\home"));
  const ask = async (card) => { cards.push(card); return typeof answer === "function" ? answer({ downloads }) : answer; };
  return { cards, downloads, give: (file, host = "leap.gradious.com", more = {}) => fileToGive({ files, ask, ...more }, file, host), end: () => fs.rmSync(home, { recursive: true, force: true }) };
}
const win = { skip: process.platform !== "win32" && "Windows paths" };

test("the card names the file, where it is and the site; a click gives just that file", win, async () => {
  const s = setup();
  const got = await s.give("Downloads\\field.jpg");
  assert.deepEqual(got, { name: "field.jpg", type: "image/jpeg", data: Buffer.from("PIXELS").toString("base64") });
  assert.match(s.cards[0].title, /field\.jpg to leap\.gradious\.com/); assert.match(s.cards[0].reason, /Downloads\\field\.jpg \(6 bytes\)/);
  await s.give("Downloads\\field.jpg");
  assert.equal(s.cards.length, 2, "one click is one upload");
  s.end();
});

test("no click, no upload; secrets, folders and read-only requests never get as far as the card", win, async () => {
  const s = setup(false);
  await assert.rejects(s.give("Downloads\\field.jpg"), /didn't allow/);
  assert.equal(s.cards.length, 1);
  await assert.rejects(s.give("Downloads\\.env"), /keys, sign-ins/);
  await assert.rejects(s.give("Downloads"), /no file/);
  await assert.rejects(s.give("Downloads\\field.jpg", "a.com", { readOnly: () => true }), /only to read/);
  assert.equal(s.cards.length, 1);
  s.end();
});

test("a file changed while the card is up isn't what is given", win, async () => {
  const s = setup(({ downloads }) => { fs.writeFileSync(path.join(downloads, "field.jpg"), "SECRET"); return true; });
  assert.equal(Buffer.from((await s.give("Downloads\\field.jpg")).data, "base64").toString(), "PIXELS");
  s.end();
});

test("a long address shows its end, which says whose it is, and names can't be turned round", win, async () => {
  const s = setup();
  await s.give("Downloads\\field.jpg", `indeed.com.${"a".repeat(90)}.evil.com`);
  assert.match(s.cards[0].title, /to \u2026a+\.evil\.com$/);
  fs.writeFileSync(path.join(s.downloads, "a\u202egpj.exe"), "x");
  await s.give("Downloads\\a\u202egpj.exe");
  assert.doesNotMatch(s.cards[1].title, /\u202e/);
  s.end();
});
