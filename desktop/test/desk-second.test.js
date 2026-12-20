/* Vormir's own Windows, without opening one: the real worker and the real pipes, run in this session; only the window
   is pretended. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { SecondDesktop } = require("../desk-second");
const { DeskHelper } = require("../desk-helper");

const onWindows = { skip: process.platform !== "win32" };
const WORKER = path.join(__dirname, "..", "desk-second-worker.ps1");
const until = async (f, ms = 8000) => { const end = Date.now() + ms; while (!f() && Date.now() < end) await new Promise((r) => setTimeout(r, 15)); return f(); };

function second({ free = 8e9, allowed = true, signs = true } = {}) {
  const log = [], win = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
  const say = (event, code = 0) => win.stdout.write(`${JSON.stringify({ event, code })}\n`);
  win.stdin.setEncoding("utf8").on("data", (t) => {
    for (const w of t.trim().split("\n")) {
      log.push(w);
      if (w === "watch") say("shown");
      if (w === "hide") say("hidden");
      if (w === "end") { win.stdout.end(); win.emit("close", 0); }
    }
  });
  let proc = null;
  const run = () => { setImmediate(() => { say("connected"); if (signs) say("signed_in"); else say("disconnected", 2308); }); return win; };
  const tell = async (what, ...args) => {
    log.push(what);
    if (what === "check") return { allowed };
    if (what === "start" && !proc) proc = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", WORKER, ...args], { windowsHide: true, stdio: "ignore" });
    return {};
  };
  return { s: new SecondDesktop({ free: () => free, run, tell }), log, worker: () => proc };
}
const cleanUp = (t, worker) => t.after(() => { if (worker() && worker().exitCode === null) worker().kill(); });

test("too little memory, not allowed, not signed in: it says why, and nothing stays open", async () => {
  const low = second({ free: 1.3e9 });
  await assert.rejects(low.s.start(), /needs about 2\.5 GB .* 1\.2 GB is free/);
  assert.deepEqual(low.log, []);
  const no = second({ allowed: false });
  await assert.rejects(no.s.start(), (err) => err.notAllowed === true);
  const left = second({ signs: false });
  await assert.rejects(left.s.start(), /closed the second session \(2308\)/);
  for (const x of [no, left]) assert.deepEqual([x.s.phase, x.s.window, x.s.server], ["off", null, null]);
  assert.ok(left.log.includes("end"));
});

test("the same helper works there, over the pipe; watch, hide and end do what they say", onWindows, async (t) => {
  const { s, log, worker } = second(), states = [];
  cleanUp(t, worker);
  s.on("state", (x) => states.push(x.phase));
  await s.start();
  assert.deepEqual([s.phase, [...new Set(states)]], ["ready", ["opening", "starting", "ready"]]);
  const helper = new DeskHelper({ spawn: (...a) => s.spawn(...a) });
  assert.deepEqual(await helper.call("ping"), { ok: true });
  assert.ok((await helper.call("displays")).length >= 1);
  s.watch();
  assert.ok(await until(() => s.shown));
  s.hide();
  assert.ok(await until(() => !s.shown));

  // What goes in comes out whole: every letter, spaces and quotes in arguments, and a lot of it.
  const words = `a "b c" \\ \u0C24\u0C46\u0C32\u0C41\u0C17\u0C41 ${"x".repeat(200000)}`, arg = 'one "two" three\\';
  const echo = s.spawn(process.execPath, ["-e", "process.stdout.write(process.argv[1]+'|'+process.env.VX+'|');process.stdin.pipe(process.stdout)", arg], { env: { ...process.env, VX: "yes it is" } });
  let out = "";
  echo.stdout.setEncoding("utf8").on("data", (d) => { out += d; });
  echo.stdin.end(words);
  assert.equal(await new Promise((r) => echo.on("exit", r)), 0);
  assert.ok(out === `${arg}|yes it is|${words}`, `${out.length} letters came back: ${out.slice(0, 60)}`);

  // Opened as a double-click would: it goes on by itself, and one that can't be opened says so.
  const mark = path.join(require("node:os").tmpdir(), `vx-open-${process.pid} it's.txt`);
  await s.open(process.execPath, ["-e", "require('fs').writeFileSync(process.argv[1],'x')", mark]);
  assert.ok(await until(() => require("node:fs").existsSync(mark)));
  require("node:fs").rmSync(mark);
  await assert.rejects(s.open("no-such-file.abc"));

  const stuck = s.spawn(process.execPath, ["-e", "console.log('up');setInterval(()=>{},1e3)"]), gone = new Promise((r) => stuck.on("exit", r));
  await new Promise((r) => stuck.stdout.once("data", r));
  stuck.kill();
  await gone;
  assert.equal(await new Promise((r) => s.spawn("no-such-program.exe").on("exit", r)), -1);

  const workerGone = new Promise((r) => worker().on("exit", r)), helperGone = new Promise((r) => helper.proc.on("exit", r));
  await s.end();
  await Promise.all([helperGone, workerGone]);
  assert.deepEqual([s.phase, s.far.size, log.includes("end")], ["off", 0, true]);
  await assert.rejects(helper.call("ping"), /isn't open/);
});

test("if it is closed while Helios works there, the helper ends with it and it says so", onWindows, async (t) => {
  const { s, worker } = second();
  cleanUp(t, worker);
  await s.start();
  const helper = new DeskHelper({ spawn: (...a) => s.spawn(...a) });
  await helper.call("ping");
  worker().kill();
  assert.ok(await until(() => s.phase === "off"));
  assert.match(s.why, /was closed/);
  await assert.rejects(helper.call("ping"));
});

test("nobody gets in without the secret, and they don't keep the worker out", onWindows, async (t) => {
  const net = require("node:net"), { s, worker } = second();
  cleanUp(t, worker);
  const begun = s.start();
  assert.ok(await until(() => s.server && s.server.listening));
  const stranger = net.connect(`\\\\.\\pipe\\${s.pipe}`);
  let heard = "", gone = false;
  stranger.on("data", (d) => { heard += d; }).on("close", () => { gone = true; }).on("error", () => {});
  stranger.write(`${"0".repeat(48)}\n{"hello":1}\n`);
  await begun;
  assert.ok(await until(() => gone));
  assert.deepEqual([heard, s.phase], ["", "ready"]);
  await s.end();
});

test("closed while it opens: it stays closed; opened while it closes: it opens afterwards", onWindows, async (t) => {
  const a = second();
  cleanUp(t, a.worker);
  const opening = a.s.start();
  await a.s.end();
  await assert.rejects(opening, /closed while it opened/);
  assert.deepEqual([a.s.phase, a.s.window], ["off", null]);
  const b = second();
  cleanUp(t, b.worker);
  await b.s.start();
  const closing = b.s.end();
  const again = b.s.start();
  await closing;
  // The pretended window can be opened only once, so it is enough that it asks for a new one.
  again.catch(() => {});
  assert.ok(await until(() => b.log.filter((x) => x === "check").length === 2));
  await b.s.end();
});

test("ended before it had begun: it ends all the same", onWindows, async (t) => {
  const { s, worker } = second();
  cleanUp(t, worker);
  await s.start();
  for (let i = 0; i < 5; i += 1) {
    const p = s.spawn(process.execPath, ["-e", "setInterval(()=>{},1e3)"]), gone = new Promise((r) => p.on("exit", r));
    setTimeout(() => p.kill(), i);
    await gone;
  }
  await s.end();
});
