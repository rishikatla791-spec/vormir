/* node --test desktop/test/ */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { realChanges } = require("../desk-follow");

test("a file that is only read hasn't changed; one that is saved, made or deleted has, once", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vx-follow-")), file = path.join(dir, "a.js"), late = path.join(dir, "b.js");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(file, "1");
  const at = (f, s) => fs.utimesSync(f, new Date(), new Date(s)), begin = Date.now();
  at(file, begin - 5000);
  const changed = realChanges({ since: begin });
  assert.equal(changed(file), false);
  fs.readFileSync(file); at(file, begin - 5000);             // looked at again
  assert.equal(changed(file), false);
  at(file, begin + 1000);
  assert.deepEqual([changed(file), changed(file)], [true, false]);
  at(file, begin - 9000);                                    // an older version put back
  assert.equal(changed(file), true);
  assert.equal(changed(late), true);                         // told of, and gone already
  fs.writeFileSync(late, "x"); at(late, begin + 2000);
  assert.deepEqual([changed(late), changed(late)], [true, false]);
  fs.rmSync(file);
  assert.deepEqual([changed(file), changed(file)], [true, false]);
});
