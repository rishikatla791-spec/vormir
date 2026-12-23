/* node --test desktop/test/ : Helios waits while the user uses the mouse or keyboard, then carries on. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DesktopConnector } = require("../desk-connector");
const { UserHands } = require("../desk-hands");
const { DeskHelper } = require("../desk-helper");
const { WhatsAppWindow } = require("../desk-whatsapp-window");

const VORMIR = 1;
const notes = { handle: 9, app: "notes.exe", appName: "Notes", title: "Notes", pid: 5, bounds: [0, 0, 800, 600] };
const word = { handle: 7, app: "winword.exe", appName: "Word", title: "Essay", pid: 6, bounds: [0, 0, 800, 600] };
const vormir = { handle: 3, app: "electron.exe", appName: "Vormir", title: "Vormir", pid: VORMIR, bounds: [0, 0, 800, 600] };

/* A PC with a clock of its own: waiting moves it on, and hands(at) says what the user is doing by then. */
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vx-hands-"));
  const pc = { now: 1e9, front: notes, pointer: { x: 500, y: 300 }, moved: null, used: {}, over: {}, calls: [], states: [], every: () => {} };
  const real = Date.now;
  Date.now = () => pc.now;
  const helper = {
    start: async () => {}, kill() {},
    call: async (op, args) => {
      pc.calls.push(op === "window" ? `window:${args.handle}` : op);
      if (op === "cursor") {
        const used = Object.fromEntries(Object.entries(pc.used).map(([pid, at]) => [pid, pc.now - at]));
        const over = Object.fromEntries(Object.entries(pc.over).map(([pid, at]) => [pid, pc.now - at]));
        const last = Math.max(pc.moved ?? -1, ...Object.values(pc.used));
        return { ...pc.pointer, idle: last < 0 ? -1 : pc.now - last, used, over };
      }
      if (op === "foreground") return pc.front;
      if (op === "windows") return [notes, word, vormir];
      if (op === "window") { pc.front = [notes, word, vormir].find((w) => w.handle === args.handle); return {}; }
      if (op === "at") return { ...pc.front, element: {} };
      if (op === "screenshot") return { width: 1000, height: 800, scale: 1, origin: [0, 0] };
      if (op === "launch") { pc.front = notes; return { opened: "Notes" }; }
      if (op === "ui_read") return { window: notes, elements: [{ id: 1, role: "button", name: "Bold", bounds: [10, 10, 20, 20] }] };
      if (op === "ui_act") return { via: "invoke" };
      return {};
    },
  };
  const hud = { show() {}, hide() {}, cancelAsk() {}, clearPath() {}, effect() {}, handles: () => new Set(), state: (s) => pc.states.push(s), ask: async () => true };
  const desk = new DesktopConnector({ helper, hud, dataDir: () => dir, selfPids: () => new Set([VORMIR]), send: () => {} });
  desk.hands = new UserHands(desk, { sleep: async (ms) => { pc.now += ms; pc.every(pc.now); } });
  desk.setEnabled(true);
  desk.asked();
  t.after(() => { Date.now = real; desk.setEnabled(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
  const start = pc.now;
  return { desk, pc, waited: () => pc.now - start, did: (op) => pc.calls.filter((c) => c === op).length,
    asked: async () => { pc.now += 1000; desk.asked(); pc.now += 1000; }, move: () => { pc.moved = pc.now; pc.pointer = { x: pc.pointer.x + 60, y: 300 }; },
    use: (win) => { pc.front = win; pc.used[win.pid] = pc.now; }, step: async (ms = 1000) => { pc.now += ms; } };
}

test("the user moves the mouse: Helios waits, and carries on by itself", async (t) => {
  const s = setup(t);
  await s.desk.screenshot({});
  await s.desk.click({ x: 500, y: 300 });
  await s.step();
  s.move();
  const until = s.pc.now + 5000;
  s.pc.every = (now) => { if (now < until) s.move(); };
  await s.desk.click({ x: 400, y: 300 });
  assert.equal(s.did("click"), 2);
  assert.ok(s.pc.now - until >= 1000 && s.pc.now - until < 1600, `${s.pc.now - until} ms after they stopped`);
  assert.equal(s.desk.snapshot().paused, null);
  const waiting = s.pc.states.find((x) => x.holding);
  assert.equal(waiting.state, "paused");
  assert.match(waiting.holding, /carry on/);
  assert.equal(s.desk.snapshot().holding, "");
});

test("a mouse that was moved and has been still since costs no time", async (t) => {
  const s = setup(t);
  await s.desk.screenshot({});
  await s.desk.click({ x: 500, y: 300 });
  s.move();
  await s.step(4000);
  const before = s.pc.now;
  await s.desk.click({ x: 400, y: 300 });
  assert.equal(s.pc.now, before);
});

test("the user writes in another app: nothing goes there, and it carries on in its own window", async (t) => {
  const s = setup(t);
  await s.desk.type({ text: "one" });
  await s.step();
  s.use(word);
  const until = s.pc.now + 8000;
  s.pc.every = (now) => { if (now < until) s.use(word); };
  let front = null;
  const call = s.desk.helper.call;
  s.desk.helper.call = async (op, args) => { if (op === "type") front = s.pc.front; return call(op, args); };
  await s.desk.type({ text: "two" });
  assert.equal(front, notes);
  assert.equal(s.did("window:9"), 1);
  assert.ok(s.pc.now - until >= 2800, "a pause to think isn't the end");
});

test("what the user does after Helios only looked counts too", async (t) => {
  const s = setup(t);
  await s.desk.read({});
  await s.step(500);
  s.use(word);
  await s.step(5000);
  await s.desk.type({ text: "x" });
  assert.equal(s.pc.front, notes);
});

test("the user used the same app: the step isn't done, and Helios looks again first", async (t) => {
  const s = setup(t);
  await s.desk.screenshot({});
  await s.desk.click({ x: 500, y: 300 });
  await s.step();
  s.use(notes);
  await assert.rejects(s.desk.click({ x: 400, y: 300 }), /NOT done.*Look at it first/);
  assert.equal(s.did("click"), 1);
  await assert.rejects(s.desk.click({ x: 400, y: 300 }), /desktop_screenshot first/, "the old picture is no good any more");
  await s.desk.screenshot({});
  await s.desk.click({ x: 400, y: 300 });
  assert.equal(s.did("click"), 2);
  assert.equal(s.desk.snapshot().paused, null);
});

test("a button in the app the user changed isn't pressed either, and that app comes to the front to be read", async (t) => {
  const s = setup(t);
  await s.desk.read({ window_handle: "9" });
  await s.desk.act({ element_id: 1 });
  await s.step();
  s.use(notes);
  s.use(word);
  await assert.rejects(s.desk.act({ element_id: 1 }), /NOT done/);
  assert.equal(s.did("ui_act"), 1);
  assert.equal(s.pc.front, notes);
});

test("watching Vormir work doesn't hold up what needs no mouse", async (t) => {
  const s = setup(t);
  await s.desk.read({ window_handle: "9" });
  await s.desk.act({ element_id: 1 });
  await s.step(200);
  s.use(vormir);
  s.pc.every = () => s.use(vormir);
  await s.desk.act({ element_id: 1 });
  assert.equal(s.waited(), 200);
  assert.equal(s.did("ui_act"), 2);
});

test("the user goes on for minutes: Helios is told to ask again, then it is handed back with Resume", async (t) => {
  const s = setup(t);
  await s.desk.type({ text: "one" });
  await s.step();
  s.use(word);
  s.pc.every = () => s.use(word);
  for (let i = 0; i < 5; i += 1) await assert.rejects(s.desk.type({ text: "two" }), /NOT done yet.*call it again now/);
  assert.equal(s.desk.snapshot().paused, null);
  await assert.rejects(s.desk.type({ text: "two" }), /handed control back/);
  assert.equal(s.desk.snapshot().paused, "you're using the PC");
  assert.equal(s.did("type"), 1);
});

test("one list of steps never waits longer than Vormir's bridge does", async (t) => {
  const s = setup(t);
  await s.desk.screenshot({});
  s.pc.every = () => { if (s.pc.now % 40000 > 1500) s.move(); };        // still for a moment, again and again
  const from = s.pc.now;
  s.move();
  const r = await s.desk.hands.inOneCall(() => s.desk.run({ steps: Array.from({ length: 6 }, () => ({ do: "click", x: 400, y: 300 })), read_after: false }));
  assert.ok(s.pc.now - from < 70000, `${s.pc.now - from} ms`);
  assert.ok(r.done.length === 6 || /call it again/.test(r.failed), r.failed);
});

test("a click elsewhere at the last moment: nothing is typed", async (t) => {
  const s = setup(t);
  await s.desk.type({ text: "one" });
  await s.step();
  s.use(word);
  await s.step(5000);
  s.pc.every = () => s.use(word);
  await assert.rejects(s.desk.type({ text: "two" }), /NOT done/);
  assert.equal(s.did("type"), 1);
});

test("Stop, Resume and a finished reply end the waiting at once", async (t) => {
  for (const how of ["halt", "resume", "over"]) {
    const s = setup(t);
    await s.desk.type({ text: "one" });
    await s.step();
    s.use(word);
    let n = 0;
    s.pc.every = () => { n += 1; if (n <= 3) s.use(word); if (n === 3) { if (how === "halt") s.desk.halt(); else if (how === "resume") s.desk.resume(); else s.desk.turn("done", "ok"); } };
    const two = s.desk.type({ text: "two" });
    if (how === "resume") { await two; assert.equal(s.pc.front, notes); } else { await assert.rejects(two); assert.equal(s.did("type"), 1); }
    assert.ok(n <= 4, how);
    assert.equal(s.desk.snapshot().holding, "");
  }
});

test("answering a card, a new request and other modes aren't the user taking over", async (t) => {
  const s = setup(t);
  await s.desk.type({ text: "one" });
  await s.step();
  s.use(notes);
  s.desk.asked();
  await s.desk.type({ text: "two" });
  assert.equal(s.waited(), 1000);
  await s.step();
  s.desk.setWay("background");
  s.use(notes);
  await s.desk.read({ window_handle: "9" });
  await s.desk.act({ element_id: 1 });
  assert.equal(s.waited(), 2000);
});

test("an app Helios only opened: what the user wrote in it meanwhile is seen", async (t) => {
  const s = setup(t);
  await s.asked();
  s.pc.front = word;                                   // so that Notes coming to the front is seen at once
  await s.desk.launchApp({ name: "Notes" });
  await s.step();
  s.use(notes);
  await assert.rejects(s.desk.type({ text: "x" }), /NOT done.*Look at it first/);
  await assert.rejects(s.desk.type({ text: "x" }), /NOT done/, "until it has looked, trying again changes nothing");
  await s.desk.screenshot({});
  await s.desk.type({ text: "x" });
  assert.equal(s.did("type"), 1);
});

test("a place in a picture is about the window that was in it, not the one Helios worked in before", async (t) => {
  const s = setup(t);
  await s.desk.read({ window_handle: "9" });
  await s.desk.act({ element_id: 1 });
  s.pc.front = word;                                   // the click opened it
  await s.step();
  await s.desk.screenshot({});
  s.use(vormir);
  await s.step(5000);
  await s.desk.click({ x: 400, y: 300 });
  assert.equal(s.pc.front, word);
  await s.step();
  await s.desk.screenshot({});
  await s.step(50);
  s.use(word);
  await s.step(5000);
  await assert.rejects(s.desk.click({ x: 400, y: 300 }), /NOT done/);
  await s.desk.screenshot({});
  s.pc.over[word.pid] = s.pc.now + 10;                 // the wheel turned over it
  await s.step(5000);
  await assert.rejects(s.desk.click({ x: 400, y: 300 }), /NOT done/);
  assert.equal(s.did("click"), 1);
});

test("the first step of a request doesn't go where the user is writing", async (t) => {
  const s = setup(t);
  await s.asked();
  s.use(word);
  await assert.rejects(s.desk.type({ text: "x" }), /NOT done/);
  assert.equal(s.did("type"), 0);
});

test("a new request ends a step that waits for an old one; words added while Helios works don't", async (t) => {
  for (const busy of [false, true]) {
    const s = setup(t);
    s.desk.thinking = busy;
    await s.desk.type({ text: "one" });
    await s.step();
    s.use(word);
    let n = 0;
    s.pc.every = () => { n += 1; if (n === 3) s.desk.asked(); };
    const two = s.desk.type({ text: "two" });
    if (busy) { await two; assert.equal(s.pc.front, notes); } else await assert.rejects(two, /something new/);
    assert.equal(s.did("type"), busy ? 2 : 1);
  }
});

test("a press that was held back is never told as pressed", async (t) => {
  const s = setup(t);
  await s.desk.read({ window_handle: "9" });
  await s.desk.act({ element_id: 1 });
  const read = s.desk.read.bind(s.desk);
  s.desk.read = async (a) => { const r = await read(a); await s.step(); s.use(notes); return r; };
  await assert.rejects(s.desk.byName.press({ name: "Bold" }), (err) => err.notDone === true && err.acted === false);
});

test("many steps that each wait are still one tool call", async (t) => {
  const s = setup(t);
  await s.desk.type({ text: "one" });
  await s.step();
  s.use(word);
  s.pc.every = () => s.use(word);
  const from = s.pc.now;
  await s.desk.hands.inOneCall(async () => { for (let i = 0; i < 5; i += 1) await s.desk.type({ text: "two" }).catch(() => {}); });
  assert.ok(s.pc.now - from < 62000, `${s.pc.now - from} ms`);
});

test("what a tool call left running has no end of its own", async (t) => {
  const s = setup(t);
  let later;
  await s.desk.hands.inOneCall(async () => { await s.desk.type({ text: "one" }); later = new Promise((r) => setTimeout(r, 5)).then(() => s.desk.type({ text: "two" })); });
  await s.step(70000);
  s.use(word);
  await later;
  assert.equal(s.did("type"), 2);
});

test("a picture of the screen says nothing about an app under other windows", async (t) => {
  const s = setup(t);
  await s.desk.read({ window_handle: "9" });
  await s.step();
  s.use(notes);
  s.use(word);
  await s.step(4000);
  await s.desk.screenshot({});
  await assert.rejects(s.desk.act({ element_id: 1 }), /NOT done/);
});

test("WhatsApp: words the user started in the box are never written over, and nothing is tried twice", async () => {
  const calls = [], wa = Object.create(WhatsAppWindow.prototype);
  wa.right = () => true;
  wa.chat = async () => ({ open: true, draft: "I was just wri" });
  wa.front = async () => { calls.push("front"); return "9"; };
  await assert.rejects(wa.write("Hello"), (err) => err.unsent === true && err.notDone === true && /started writing/.test(err.why));
  assert.deepEqual(calls, []);
  wa.chat = async () => ({ open: true, to: "Sam", draft: "ok" });
  await assert.rejects(wa.write("ok, see you there"), /started writing/, "also when the message happens to begin like it");
  // What it left there itself, it may write over.
  let draft = "";
  Object.assign(wa, { chat: async () => ({ open: true, to: "Sam", draft }), part: async () => ({ id: 1 }), uncover: async () => false, inFront: async () => {}, until: async (f) => f(),
    desktop: { act: async () => {}, key: async () => {}, type: async ({ text }) => { calls.push(text); draft = calls.length > 1 ? "First tr" : ""; } } });
  calls.length = 0;
  calls.push("-");
  await assert.rejects(wa.write("First try"), /didn't take/);
  await assert.rejects(wa.write("Second"), /didn't take/);
  assert.deepEqual(calls.filter((c) => c !== "front"), ["-", "First try", "Second"]);
});

test("the real helper tells the user's hands from Helios's own", { skip: process.platform !== "win32" }, async (t) => {
  const helper = new DeskHelper();
  t.after(() => helper.kill());
  await helper.call("cursor");
  await new Promise((r) => setTimeout(r, 300));
  const before = await helper.call("cursor");
  assert.deepEqual(Object.keys(before).sort(), ["idle", "over", "used", "x", "y"]);
  // Where the pointer already is, and a key no keyboard has: nothing on this PC notices.
  await helper.call("move", { x: before.x, y: before.y });
  await helper.call("key", { keys: "f22" });
  await new Promise((r) => setTimeout(r, 120));
  const after = await helper.call("cursor");
  assert.ok(after.idle === -1 || after.idle > 100 || before.idle < 1000, `Helios's own key counted as the user's: ${JSON.stringify([before, after])}`);
});
