/* node --test desktop/test: a link to a file in an answer shows that file in its folder. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { showFile } = require("../show-file");

let electron = null;
try { electron = require("electron"); } catch (err) { /* not installed here, as in CI: skipped */ }
const ready = typeof electron === "string";

test("links to files in an answer, on the chat page's own scripts", { skip: !ready && "Electron isn't installed" }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vormir-links-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const said = await new Promise((ok) => execFile(electron, [path.join(__dirname, "file-links.page.js"), dir], { env, timeout: 30000, windowsHide: true }, (err, stdout, stderr) => ok(`${stdout}\n${err ? `${err}\n${stderr}` : ""}`)));
  const line = /^RESULT (.+)$/m.exec(said);
  assert.ok(line, said.slice(-1500));
  const out = JSON.parse(line[1]);
  assert.equal(out.error, undefined);
  const files = ["C:\\Users\\me\\My Site\\index.html", "C:\\work\\a.js", "C:\\C#\\a.cs", "C:\\My é\\100%.txt"];
  assert.deepEqual(out.web.slice(0, 4), files.map((f, i) => ["SPAN", ["index.html", "line 7", "cs", "half"][i], f, "local-file"]), "in a browser: its name, and where it is");
  assert.deepEqual(out.desk.slice(0, 4).map((x) => [x[0], x[2]]), files.map((f) => ["BUTTON", f]), "in the desktop app: a button");
  assert.deepEqual(out.desk.slice(4, 7).map((x) => x.slice(0, 2)), [[null, "share"], ["A", "site"], [null, "bad"]], "never a network path or a script");
  assert.deepEqual(out.asked, [...files, "C:\\a\" onclick=\"x.txt"], "a quote in a name stays in the name");
  assert.deepEqual(out.told, ["It isn't there any more."]);
  assert.equal(out.handlers, 0);
});

test("a file is shown in its folder, never opened; a folder is opened", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vormir-show-")), file = path.join(dir, "run.bat");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(file, "x");
  const did = [], shell = { showItemInFolder: (p) => did.push(["show", p]), openPath: async (p) => { did.push(["open", p]); return ""; } };
  const real = fs.realpathSync.native(dir);
  assert.equal(await showFile(file, shell), ""); assert.equal(await showFile(dir, shell), "");
  assert.deepEqual(did, [["show", path.join(real, "run.bat")], ["open", real + path.sep]]);
  assert.equal(await showFile(path.join(dir, "gone.txt"), shell), "gone.txt isn't there any more.");
  for (const bad of ["\\\\server\\share\\x", "//server/share", "x.txt", "C:x", "", null, "C:\\a\0b", "http://x", `C:\\${"a".repeat(2000)}`]) assert.match(await showFile(bad, shell), /isn't a file on this PC/);
  assert.equal(did.length, 2);
});
