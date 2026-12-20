/* Tasks in Vormir's own Windows, with a pretended second session: what is asked, in which order, and how each ends. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { OwnDesk, ownTask } = require("../desk-own");
const { asHelios } = require("../desk-consent");
const policy = require("../desk-policy");

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const WIN = { handle: 7, app: "WhatsApp.Root.exe", appName: "WhatsApp", title: "WhatsApp", bounds: [0, 0, 900, 700] };
const part = (id, role, name) => ({ id, role, name, value: "", bounds: [300, 560 + id * 20, 200, 18], actions: ["click"] });

function own(t, { start = async () => {}, idleMs } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vx-own-")), log = { begun: [], halted: [], told: [], did: [], opened: [], second: [] };
  const second = Object.assign(new EventEmitter(), { phase: "off", shown: false, why: "", session: 0,
    state() { return { phase: this.phase, shown: this.shown, why: this.why }; },
    to(phase, why = "") { this.phase = phase; this.why = why; this.emit("state", this.state()); },
    async start() { if (this.phase === "ready") return; log.second.push("start"); this.to("opening"); try { await start(log.second.length); } catch (err) { this.to("off", err.message); throw err; } this.to("ready"); },
    async allow() { log.second.push("allow"); },
    async open(file, args = []) { log.opened.push([path.basename(file), ...args]); },
    async end() { log.second.push("end"); this.to("off"); }, leave() { log.second.push("leave"); }, watch() {}, hide() {}, spawn() { throw new Error("nothing is started in this test"); } });
  const d = new OwnDesk({ second, rules: () => policy.cleanRules(null), system: null, files: {}, service: null, dataDir: () => dir, idleMs,
    begin: (x) => log.begun.push(x), halt: (q) => log.halted.push(q), notify: (n) => log.told.push(n) });
  const windows = [WIN];
  d.helper.start = async () => ({});
  d.helper.kill = () => {};
  const answer = async (op, a) => {
    if (["ui_act", "key", "click", "type", "launch", "window"].includes(op)) log.did.push(`${op} ${a.element || a.keys || a.name || a.action || ""}`.trim());
    return { windows, foreground: WIN, start_apps: [], cursor: { x: 900, y: 900 }, ui_read: { window: WIN, elements: [part(1, "edit", "Type a message to Sam"), part(2, "button", "Send")], total: 2 }, ui_act: { via: "invoke" }, at: WIN, focused: null }[op] ?? {};
  };
  // The helper's own rule for browsers stays; only what would go to the session is pretended.
  const real = d.helper.call.bind(d.helper);
  d.helper.call = (op, a = {}, ms) => (op === "launch" && d.browser.find(String(a.name || "")) ? real(op, a, ms) : answer(op, a));
  t.after(() => { clearTimeout(d.idle); d.desktop.setEnabled(false); fs.rmSync(dir, { recursive: true, force: true }); });
  const helios = (f) => asHelios.run(true, f);
  return { d, second, log, helios, windows, press: (name) => helios(() => d.desktop.byName.press({ name, wait: 50 })) };
}

test("which requests are meant for it", () => {
  for (const [said, task] of Object.entries({ "in your own windows, make a chart of my expenses": "make a chart of my expenses", "Make a chart of my expenses in your own Windows.": "Make a chart of my expenses", "in the background: rename the photos": "rename the photos",
    "do this in the background, rename the photos": "rename the photos", "in vormir's own windows draw a cat": "draw a cat", "in your own desktop: open paint and draw a house": "open paint and draw a house" })) assert.equal(ownTask(said), task, said);
  for (const said of ["background mode", "open windows settings", "put chrome in the background", "what runs in the background", "make the background blue", "in windows, where is the control panel", "play music in the background", "change my desktop background, please", "show the windows on my desktop"]) assert.equal(ownTask(said), "", said);
});

test("one task at a time, each with a chat of its own, and the user is told", async (t) => {
  const { d, log } = own(t);
  assert.deepEqual([d.task("first").before, d.task("second").before], [0, 1]);
  await tick(5);
  assert.deepEqual([log.begun.map((b) => b.text), log.second], [["first"], ["start"]]);
  d.began({ id: log.begun[0].id, chatId: 11, queryId: "q1" });
  d.turn(11, "thinking");
  assert.deepEqual([d.state().doing.text, d.state().doing.chatId, d.state().waiting.length], ["first", 11, 1]);
  d.turn(99, "done", "another chat");
  assert.equal(d.state().doing.text, "first");
  d.turn(11, "done", "The file is in Documents.");
  await tick(5);
  assert.deepEqual([log.told[0].title, log.told[0].chatId, log.begun[1].text], ["Vormir finished a task", 11, "second"]);
  assert.match(log.told[0].body, /The file is in Documents/);
  d.began({ id: log.begun[1].id, chatId: 12, queryId: "q2" });
  d.turn(11, "idle");                                        // the first one's reply, late
  assert.equal(d.state().doing.text, "second");
  d.turn(12, "failed", "It didn't open.");
  assert.deepEqual([d.state().doing, d.state().last.ok, log.told[1].title], [null, false, "Vormir couldn't finish a task"]);
});

test("Windows hasn't allowed it: the task waits for the user's yes, and then begins", async (t) => {
  let no = true;
  const { d, log, second } = own(t, { start: async () => { if (no) throw Object.assign(new Error("not yet"), { notAllowed: true }); } });
  d.task("draw a cat");
  await tick(5);
  assert.deepEqual([d.state().needsYes, d.state().waiting.length, log.begun, log.told], [true, 1, [], []]);
  no = false;
  await d.allow();
  await tick(5);
  assert.deepEqual([d.state().needsYes, log.begun.map((b) => b.text), second.phase], [false, ["draw a cat"], "ready"]);
});

test("it can't open: the task ends and says why, and nothing hangs", async (t) => {
  const { d, log } = own(t, { start: async () => { throw new Error("1.3 GB is free."); } });
  d.task("draw a cat");
  await tick(5);
  assert.deepEqual([d.state().doing, d.state().waiting, log.begun], [null, [], []]);
  assert.match(log.told[0].body, /1\.3 GB is free/);
  await assert.rejects(d.message(5, "go on"), /1\.3 GB/);
  assert.equal(d.state().doing, null);
});

test("closed, stopped, or the server gone while it works: the task ends once", async (t) => {
  for (const [end, why] of [[({ second }) => second.to("off", "Vormir's own Windows was closed."), /was closed/], [({ d }) => d.stop(), /You stopped it/], [({ d }) => d.lost(), /server restarted/]]) {
    const x = own(t);
    x.d.task("long work");
    await tick(5);
    x.d.began({ id: x.log.begun[0].id, chatId: 3, queryId: "q3" });
    end(x);
    x.d.turn(3, "idle");
    assert.equal(x.log.told.length, 1);
    assert.match(x.log.told[0].body, why);
    assert.equal(x.d.state().doing, null);
  }
});

test("the rule for sending holds there too, with the words of that task's own chat", async (t) => {
  const { d, log, press } = own(t);
  d.task("write hi to sam on whatsapp");
  await tick(5);
  d.began({ id: log.begun[0].id, chatId: 21, queryId: "q" });
  await assert.rejects(press("Send"), /Not sent/);
  d.turn(21, "done", "It is written.");
  // Another task between them doesn't take the answer over.
  d.task("what time is it");
  await tick(5);
  d.began({ id: log.begun[1].id, chatId: 22, queryId: "q" });
  d.turn(22, "done", "Noon.");
  await d.message(22, "yes");
  await assert.rejects(press("Send"), /Not sent/);
  d.turn(22, "done", "ok");
  await d.message(21, "yes, send it");
  await press("Send");
  assert.deepEqual(log.did, ["ui_act 2"]);
});

test("a task that was overheard in hands-free allows no sending", async (t) => {
  const { d, log, press } = own(t);
  d.task("send hi to sam", { overheard: true });
  await tick(5);
  d.began({ id: log.begun[0].id, chatId: 1, queryId: "q" });
  await assert.rejects(press("Send"), /Not sent/);
});

test("a second message while it works belongs to the same task; another chat has to wait", async (t) => {
  const { d, log } = own(t);
  d.task("make a list");
  await tick(5);
  d.began({ id: log.begun[0].id, chatId: 5, queryId: "q" });
  assert.equal(await d.message(5, "and print it"), null);
  await assert.rejects(d.message(6, "hello"), /busy with another task/);
});

test("the mouse there is never taken for the user's, and while they have it, Helios waits", async (t) => {
  const { d, second, helios, log } = own(t);
  d.task("press it");
  await tick(5);
  d.desktop.lastPointer = { x: 1, y: 1, t: Date.now() };       // far from where the mouse is
  await helios(() => d.desktop.key({ keys: "ctrl+s" }));
  assert.deepEqual([log.did, d.desktop.paused], [["key ctrl+s"], null]);
  second.emit("control", true);
  let free = false;
  const waits = d.free().then(() => { free = true; });
  await tick(200);
  assert.equal(free, false);
  second.emit("control", false);
  await waits;
  assert.equal(d.state().control, false);
});

test("a browser there has a profile of its own", async (t) => {
  const { d, log } = own(t), b = d.browser.find("chrome") || d.browser.find("browser");
  if (!b) { t.skip("no browser on this PC"); return; }
  assert.deepEqual(await d.helper.call("launch", { name: b.name }), { opened: b.name });
  await d.quick.openLink("https://example.com/a?b=c&d=e");
  await d.quick.openLink("ms-settings:display");
  assert.equal(log.opened[0][0], path.basename(b.file));
  assert.match(log.opened[0][1], /^--user-data-dir=.*[\\/]own[\\/]browser-/);
  assert.equal(log.opened[1].at(-1), "https://example.com/a?b=c&d=e");
  assert.deepEqual(log.opened[2], ["ms-settings:display"]);
  for (const other of ["Paint", "Notepad", "Chrome Remote Desktop", "Microsoft Edge Dev Tools"]) assert.equal(d.browser.find(other), null, other);
});

test("with nothing to do and nothing open in it, it closes by itself; with a window open it doesn't", async (t) => {
  const { d, log, windows } = own(t, { idleMs: 30 });
  d.task("quick one");
  await tick(5);
  d.began({ id: log.begun[0].id, chatId: 1, queryId: "q" });
  d.turn(1, "done", "ok");
  await tick(90);
  assert.ok(!log.second.includes("end"));
  windows.length = 0;
  await tick(90);
  assert.ok(log.second.includes("end"));
});
