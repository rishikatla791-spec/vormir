/* The real helper: a key that another program has registered with Windows goes to Vormir only, and nothing else is kept.
   Uses Ctrl+Alt+Shift+F22, which no keyboard has, so nothing on this PC notices. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { DeskHelper } = require("../desk-helper");

const until = async (f, ms) => { const end = Date.now() + ms; while (!f() && Date.now() < end) await new Promise((r) => setTimeout(r, 10)); return f(); };

test("the talk key is Vormir's, although another program had it first", { skip: process.platform !== "win32" }, async (t) => {
  // The other program: it owns the key, says when it gets it, and presses it when told.
  const other = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "other-app.ps1")], { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
  let said = "";
  other.stdout.setEncoding("utf8").on("data", (d) => { said += d; });
  const count = (w) => said.split(w).length - 1, tell = (w) => other.stdin.write(`${w}\n`);
  const helper = new DeskHelper(), events = [];
  helper.onEvent = (e) => events.push(e);
  t.after(() => { other.kill(); helper.kill(); });
  assert.ok(await until(() => said.includes("ready"), 30000), said);
  assert.ok(said.includes("owns"), said);

  const press = async () => { const n = count("pressed"); tell("press"); assert.ok(await until(() => count("pressed") > n, 5000), said); await new Promise((r) => setTimeout(r, 250)); };
  await press();
  assert.equal(count("got it"), 1, "it works for the other program first");

  await helper.call("watch_keys", { talk: "ctrl+alt+shift+f22" });
  assert.deepEqual(await helper.call("take_key", { on: 1 }), { taken: true });
  await press();
  assert.ok(await until(() => events.includes("talk_down"), 2000), events.join());
  assert.deepEqual([events, count("got it")], [["talk_down"], 1]);
  await press();
  assert.deepEqual([events, count("got it")], [["talk_down", "talk_down"], 1]);

  await helper.call("take_key", { on: 0 });
  await press();
  assert.deepEqual([events.length, count("got it")], [2, 2], "given back");
});
