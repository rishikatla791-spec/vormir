/* node --test desktop/test: the web steps on a real page, in an Electron window that is never shown. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFile } = require("node:child_process");

let electron = null;
try { electron = require("electron"); } catch (err) { /* not installed here, as in CI: skipped */ }
const ready = typeof electron === "string";

test("web tasks: found by name, waited for, checked, and stopped at the first doubt", { skip: !ready && "Electron isn't installed" }, async () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const said = await new Promise((ok) => execFile(electron, [path.join(__dirname, "browse-steps.page.js")], { env, timeout: 90000, windowsHide: true, maxBuffer: 4e6 }, (err, stdout, stderr) => ok(`${stdout}\n${err ? `${err.message}\n${stderr}` : ""}`)));
  const line = /^RESULT (.+)$/m.exec(said);
  assert.ok(line, said.slice(-2000));
  const did = JSON.parse(line[1]);
  assert.equal(did.error, undefined);
  for (const name of ["search", "same", "form"]) assert.equal(did[name].failed, null, name);
  assert.match(did.same.done[2], /Costs 20 euro/);
  assert.ok(did.same.ms < 3000, `a page is used before its slow picture has loaded (${did.same.ms} ms)`);
  assert.match(did.form.done[2], /already on/);
  assert.match(did.form.done[3], /Chose "Large" in "Size/);
  assert.match(did.rewrites.failed, /doesn't show the text/);          // SAVE5 is not save5: said, not assumed
  assert.match(did.two.failed, /2 parts fit "delete"/);
  assert.ok(did.two.ms < 3000, "two that fit are not waited for");
  assert.match(did.grey.failed, /greyed out/);
  assert.match(did.hidden.failed, /hidden thing/);
  assert.match(did.option.failed, /No option fits "huge".*Small, Medium, Large/);
  assert.match(did.stopped.failed, /stopped/);
  assert.equal(did.stopped.done.length, 1);
  assert.ok(did.stopped.ms < 3000);

  // A code editor: written whole, read back, and only when the right file is open in it.
  assert.equal(did.code.failed, null, did.code.failed);
  assert.match(did.code.done[2], /3 lines/);
  assert.match(did.code.done[3], /body \{\n {2}text-align: center;\n\}/);
  assert.match(did.code.done[4], /save/i);
  assert.match(did.wrongFile.failed, /doesn't hold "h1 \{ \}"/);
  assert.match(did.noEditor.failed, /no code editor/i);
  assert.match(did.which.failed, /Which code editor\?.*"Notes", "Query"/);
  assert.match(did.others.done[2], /select 2/);
  assert.match(did.others.done[4], /new note/);
  assert.match(did.others.failed, /can't be written in/);
  // What a frame shows counts as on the page.
  assert.equal(did.frame.failed, null, did.frame.failed);
  assert.match(did.frame.done[1], /in a frame of the page/);
  assert.match(did.frame.done[2], /without Repetition/);
  // Something that isn't a real button is still asked about before it is pressed.
  assert.match(did.submit.failed, /held back/);
  assert.deepEqual(did.asked, ["Submit"]);
  assert.doesNotMatch(did.submit.read, /SUBMITTED/);
  // A file goes to a page only when the user allowed it, and to the page they were asked about.
  assert.equal(did.upload.failed, null, did.upload.failed);
  assert.match(did.uploadHeld.failed, /held back/);
  assert.doesNotMatch(did.uploadHeld.read, /Got /);
  assert.match(did.uploadNowhere.failed, /no place for a file/i);
  assert.deepEqual(did.files.map((f) => f[1]), [did.host, did.host]);
  // The page that was asked for, never the one before it that was still loading.
  assert.match(did.uploadNowhere.done[0], /Opened http:\/\/[\d.:]+\/$/);
});
