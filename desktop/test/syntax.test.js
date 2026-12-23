/* node --test desktop/test: every script of the app parses. A file that doesn't stops the whole app at start, and only
   the files the other tests load would show it otherwise (connectors.js, 2026-12-23). */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");

test("every script of the desktop app parses", () => {
  const files = fs.readdirSync(ROOT).filter((f) => f.endsWith(".js"));
  assert.ok(files.includes("connectors.js") && files.includes("main.js"));
  for (const f of files) {
    try { execFileSync(process.execPath, ["--check", path.join(ROOT, f)], { stdio: "pipe" }); }
    catch (err) { assert.fail(`${f} doesn't parse:\n${String(err.stderr || err.message).slice(0, 600)}`); }
  }
});
