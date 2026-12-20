/* Talking to Vormir, with a pretend engine and voice window. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Voice, aloud, NAME } = require("../desk-voice");
const { VoiceSettings, clean, shown, watched } = require("../desk-voice-settings");

const tick = () => new Promise((r) => setImmediate(r));
function talk({ says = "Set volume to 30.", installed = true, hear, set = {} } = {}) {
  const log = [], said = [], notes = [], heard = [];
  let clock = 1000;
  const speech = { has: () => installed, warm: async () => {}, stop: () => log.push("engine off"),
    hear: hear || (async (s, o) => { heard.push([s.length, o.prompt, o.language]); return typeof says === "function" ? says(heard.length) : says; }) };
  const v = new Voice({ speech, tell: (o) => log.push(o.do), settings: () => clean(set), prompt: async () => "Chrome", onSaid: (t) => said.push(t), onStop: () => said.push("STOP"), onNote: (t) => notes.push(t), now: () => clock });
  const ev = (type, more = {}) => v.heard({ type, id: v.id, ...more });
  return { v, log, said, notes, heard, ev, wait: (ms) => { clock += ms; } };
}
const clip = (n = 900, more = {}) => ({ spoke: true, voicedMs: n, samples: new Int16Array(n), ...more });

test("hold, speak, let go: the words are handed on once", async () => {
  const p = talk();
  p.v.press(); p.ev("open");
  assert.equal(p.v.state().phase, "listening");
  p.wait(1500); p.v.release();
  assert.deepEqual(p.log, ["listen", "finish"]);
  p.ev("clip", clip()); await tick(); await tick();
  assert.deepEqual([p.said, p.v.state().phase, p.heard[0][1]], [["Set volume to 30."], "off", "Chrome"]);
});

test("a tap listens until they stop speaking, and a second tap ends it", async () => {
  const p = talk();
  p.v.press(); p.wait(120); p.v.release();
  assert.deepEqual(p.log, ["listen", "auto"]);
  p.v.press();
  assert.deepEqual(p.log, ["listen", "auto", "finish"]);
  p.v.release();
  p.ev("clip", clip()); await tick(); await tick();
  assert.deepEqual(p.said, ["Set volume to 30."]);
});

test("what was read at a pause is used when nothing more was said, and read again when there was", async () => {
  const p = talk({ says: (n) => (n === 1 ? "Open Chrome" : "Open Chrome and search for cats") });
  p.v.press(); p.ev("open"); p.ev("sofar", clip(500)); await tick(); await tick();
  assert.equal(p.v.state().words, "Open Chrome");
  p.ev("clip", clip(500)); await tick(); await tick();
  assert.deepEqual([p.said, p.heard.length], [["Open Chrome"], 1]);
  const q = talk({ says: (n) => (n === 1 ? "Open Chrome" : "Open Chrome and search for cats") });
  q.v.press(); q.ev("open"); q.ev("sofar", clip(500)); q.ev("clip", clip(1200)); await tick(); await tick(); await tick();
  assert.deepEqual(q.said, ["Open Chrome and search for cats"]);
});

test("silence is never read: the engine would make words up", async () => {
  const p = talk();
  p.v.press(); p.wait(900); p.v.release(); p.ev("clip", { spoke: false, voicedMs: 0, samples: new Int16Array(0) }); await tick();
  assert.deepEqual([p.said, p.heard.length, p.v.state().phase], [[], 0, "off"]);
  assert.match(p.notes[0], /didn't hear/);
});

test("stop means stop, quiet only stops the talking", async () => {
  for (const [says, want] of [["Stop.", ["STOP"]], ["Vormir, cancel that!", ["STOP"]], ["Be quiet", []], ["Stop the music", ["Stop the music"]], ["", []]]) {
    const p = talk({ says });
    p.v.press(); p.ev("clip", clip()); await tick(); await tick();
    assert.deepEqual(p.said, want, says);
  }
});

test("cancelled while it was being read: nothing is done", async () => {
  let finish;
  const p = talk({ hear: () => new Promise((r) => { finish = r; }) });
  p.v.press(); p.ev("clip", clip()); await tick(); await tick();
  p.v.cancel(); finish("Delete everything"); await tick();
  assert.deepEqual([p.said, p.v.state().phase], [[], "off"]);
});

test("what goes wrong is said, and nothing sticks", async () => {
  const p = talk({ hear: async () => { throw new Error("The voice engine didn't start."); } });
  p.v.press(); p.ev("clip", clip()); await tick(); await tick();
  assert.deepEqual([p.notes, p.v.state().phase], [["The voice engine didn't start."], "off"]);
  const q = talk({ installed: false });
  q.v.press();
  assert.deepEqual([q.log, q.v.state().phase], [[], "off"]);
  assert.match(q.notes[0], /isn't set up/);
  const m = talk();
  m.v.press(); m.ev("failed", { why: "No microphone was found." });
  assert.deepEqual([m.notes, m.v.state().phase], [["No microphone was found."], "off"]);
});

test("hands-free takes only what is for Vormir, and answers may be followed without the name", async () => {
  const lines = ["I told him to open the door", "Vormir, mute.", "Volume 30", "Volume 40", "Helios", "Scroll down", "Vormir, stop listening"];
  const p = talk({ says: (n) => lines[n - 1] });
  p.v.setHandsFree(true); p.ev("open");
  const say = async () => { p.ev("clip", clip()); await tick(); await tick(); };
  await say(); assert.deepEqual(p.said, []);
  await say(); assert.deepEqual(p.said, ["mute."]);
  await say(); assert.deepEqual(p.said, ["mute."]);             // no name, and no answer before it
  p.v.answer("Muted."); p.ev("open");
  p.v.heard({ type: "spoken", id: p.v.speaking }); await say();
  assert.deepEqual(p.said.slice(1), p.v.settings().speak === "voice" ? ["Volume 40"] : []);
  p.wait(60000);
  await say(); assert.deepEqual(p.notes, ["Yes?"]);
  await say(); assert.equal(p.said.at(-1), "Scroll down");
  await say(); assert.deepEqual([p.v.hands, p.notes.at(-1)], [false, "Hands-free is off."]);
});

test("the name, as the engine writes it, and nothing that only looks like it", () => {
  for (const s of ["Vormir, mute", "Hey, Vormir, open Chrome.", "Hey, Vormer, Open Chrome.", "OK Helios, scroll down.", "Vor mir mute", "Vormeer, mute", "Helius mute"]) assert.ok(NAME.test(s), s);
  for (const s of ["warmer clothes please", "Vermeer is my favourite painter", "Former president", "Helicopter noise", "Warm water please", "Mute", "Hello there", "Vermin in the house", "Performer"]) assert.equal(NAME.test(s), false, s);
});

test("the key works while hands-free is on, without the name, and hands-free goes on after it", async () => {
  const p = talk({ says: "Volume 30" });
  p.v.setHandsFree(true); p.ev("open");
  p.v.press(); p.ev("open"); p.wait(900); p.v.release();
  assert.deepEqual([p.log, p.v.state().handsFree], [["listen", "listen", "finish"], false]);
  p.ev("clip", clip()); await tick(); await tick();
  assert.deepEqual([p.said, p.log.at(-1), p.v.hands, p.v.state().handsFree, p.v.phase], [["Volume 30"], "listen", true, true, "opening"]);
  p.v.press(); p.wait(900); p.v.release(); p.ev("clip", { spoke: false, voicedMs: 0, samples: new Int16Array(0) });
  assert.deepEqual([p.log.at(-1), p.v.hands], ["listen", true]);
  const q = talk({ hear: async () => { throw new Error("no"); } });
  q.v.setHandsFree(true); q.v.press(); q.ev("clip", clip()); await tick(); await tick();
  assert.deepEqual([q.log.at(-1), q.v.hands, q.v.phase], ["listen", true, "opening"]);
});

test("Stop, Desktop off and a crash end hands-free, and say so", () => {
  for (const end of [(p) => p.v.cancel(), (p) => p.v.stop(), (p) => p.v.heard({ type: "gone" }), (p) => p.v.setHandsFree(false)]) {
    const p = talk(), told = [];
    p.v.onHandsFree = (on) => told.push(on);
    p.v.setHandsFree(true); p.ev("open"); end(p);
    assert.deepEqual([told, p.v.hands, p.v.phase, p.v.listening], [[true, false], false, "off", false]);
  }
});

test("a crash while it is tried, or while the key is held, leaves nothing hanging", async () => {
  const p = talk(), heard = p.v.tryOnce();
  p.v.heard({ type: "gone" });
  assert.equal(await heard, "");
  p.v.press(); p.v.heard({ type: "gone" });
  assert.equal(p.v.held, false);
});

test("answers are read aloud when that is wanted, short, and talking stops them", () => {
  assert.equal(aloud("**Done.** See [x] https://a.b/c `code`"), "Done. See [x] a link code");
  assert.ok(aloud("word ".repeat(200)).length <= 241);
  assert.equal(aloud(`First one is here for you to hear now. ${"x".repeat(400)}`), "First one is here for you to hear now.");
  const p = talk();
  assert.equal(p.v.answer("Hi"), false);
  assert.equal(p.v.answer("Hi", { spoken: true }), true);
  p.v.press();
  assert.deepEqual(p.log, ["speak", "shush", "listen"]);
  assert.equal(talk({ set: { speak: "always" } }).v.answer("Hi"), true);
  assert.equal(talk({ set: { speak: "off" } }).v.answer("Hi", { spoken: true }), false);
});

test("settings: only real choices are kept", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vx-vs-")), file = path.join(dir, "voice.json");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = new VoiceSettings({ file: () => file }), usual = s.get();
  assert.deepEqual([usual.model, usual.speak, shown(usual.shortcut), watched(usual.shortcut)], ["small", "voice", "Ctrl + Alt + Space", "ctrl+alt+space"]);
  assert.deepEqual(s.set({ model: "__proto__", language: "xx", speak: 1, rate: 99, countdown: -4, shortcut: "A" }), { ...usual, rate: 2, countdown: 0 });
  s.set({ language: "hi", shortcut: "Control+Shift+F9" });
  assert.equal(new VoiceSettings({ file: () => file }).get().language, "hi");
  fs.writeFileSync(file, "{broken");
  assert.deepEqual(new VoiceSettings({ file: () => file }).get(), usual);
});
