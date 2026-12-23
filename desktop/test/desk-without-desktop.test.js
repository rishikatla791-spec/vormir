/* node --test desktop/test
   What works with Desktop off: what sees no window and uses no mouse or keyboard. Everything else still needs it. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parse } = require("../desk-phrases");
const { worksWithoutDesktop } = require("../desk-quick");
const { pc } = require("./pretend-pc");

const SYS = { volume: (a) => ({ volume: a && a.level !== undefined ? a.level : 30 }), brightness: (a) => ({ brightness: a.level }), mute: (a) => ({ muted: a.on }), wifi: (a) => ({ state: a.on ? "on" : "off" }), theme: (a) => ({ theme: a.theme }),
  info: { battery: "84%, plugged in" }, media: { now: { title: "Believer", state: "paused", app: "Spotify" } }, processes: { processes: [] } };
function off(options = {}) {
  const p = pc({ sys: SYS, ...options });
  p.desktop.enabled = false;
  return p;
}

test("the volume, however it is written, is set at once with Desktop off", async () => {
  for (const said of ["set my volume upto 50", "set my volume up to 50", "volume 50%", "increase the volume upto 50", "set my laptop's volume to 50 percent please", "volume 50 on my laptop"]) {
    const { instant, log } = off();
    const r = await instant.handle(said, { from: "chat" });
    assert.equal(r.reply, "The volume is now 50%.", said);
    assert.deepEqual(log.sys, [["volume", { level: 50 }]], said);
    assert.deepEqual(log.calls, [], "no window is looked at");
  }
});

test("a level of something else isn't this PC's", () => {
  for (const said of ["set volume to 500", "turn volume up 50", "set the volume of the video to 50", "set my game volume to 50", "make the brightness slider go to 50", "volume of a sphere radius 5", "sound 3 effects", "set volume to 50 in my app"]) {
    assert.equal(parse(said, { front: false, now: new Date() }), null, said);
  }
});

test("what else touches no window works too", async () => {
  const { instant, reminders, log } = off({ run: async (f, a) => { log.ran = [f, ...a]; } });
  const say = async (t) => (await instant.handle(t, { from: "chat" })).reply;
  assert.equal(await say("mute"), "Muted.");
  assert.equal(await say("turn off wifi"), "Wi-Fi is off.");
  assert.equal(await say("brightness 40 and volume 20"), "The brightness is now 40%. The volume is now 20%.");
  assert.match(await say("battery"), /84%/);
  assert.match(await say("pause the music"), /Believer/);
  assert.equal(await say("open display settings"), "Opened display settings.");
  assert.deepEqual(log.links, ["ms-settings:display"]);
  assert.match(await say("set a timer for 5 minutes"), /^Timer set/);
  assert.equal(reminders.clear(), 1);
  assert.equal(await say("lock my pc"), "Locked.");
  assert.deepEqual(log.calls, []);
});

test("what needs a window, or could mean the chat's own work, goes to Helios untouched", async () => {
  for (const said of ["open notepad", "volume 50 and open notepad", "close notepad", "type hello", "take a screenshot", "press enter", "open gmail", "play believer", "dark mode", "next", "pause", "shut down my pc", "minimize all windows"]) {
    const { instant, log } = off();
    assert.deepEqual(await instant.handle(said, { from: "chat" }), { handled: false }, said);
    assert.deepEqual([log.calls, log.sys, log.links], [[], [], []], said);
  }
});

test("in a chat about something else, words that don't say this PC leave it alone", async () => {
  for (const said of ["make it softer", "louder", "a bit softer", "lock the screen", "show the pictures", "show videos", "go to documents", "delete reminders", "clear all timers", "increase the brightness", "reduce brightness by 20", "turn off the screen", "turn off the display"]) {
    const p = off({ run: async () => assert.fail(said), open: async () => assert.fail(said) });
    p.reminders.add(Date.now() + 3600000, "call Dad");
    assert.deepEqual(await p.instant.handle(said, { from: "chat" }), { handled: false }, said);
    assert.deepEqual([p.log.sys, p.reminders.list().length], [[], 1], said);
    p.reminders.clear();
  }
  const p = off({ run: async () => {} });
  assert.equal((await p.instant.handle("lock my laptop", { from: "chat" })).reply, "Locked.");
  assert.equal((await p.instant.handle("brightness 40", { from: "chat" })).handled, true);
  assert.equal((await p.instant.handle("cancel my reminders", { from: "chat" })).reply, "There were no reminders.");
});

test("a user's own routine runs when all of it can", async () => {
  const p = off();
  p.recipes.make("movie time", "set volume to 60 and brightness 20");
  assert.equal((await p.instant.handle("movie time", { from: "chat" })).reply, "The volume is now 60%. The brightness is now 20%.");
});

test("Helios, with Desktop off: levels, media and answers; Wi-Fi and Bluetooth only when the user named them", async () => {
  for (const action of ["info", "processes", "volume", "mute", "brightness", "theme", undefined]) assert.equal(worksWithoutDesktop("desktop_system", { action }), true, action);
  assert.equal(worksWithoutDesktop("desktop_media", { action: "pause" }), true);
  assert.equal(worksWithoutDesktop("desktop_system", { action: "wifi", value: "off" }, "summarise this page"), false);
  assert.equal(worksWithoutDesktop("desktop_system", { action: "wifi", value: "off" }, "switch my wi-fi off na"), true);
  assert.equal(worksWithoutDesktop("desktop_system", { action: "bluetooth", value: "off" }, "switch my wifi off"), false);
  assert.equal(worksWithoutDesktop("desktop_system", { action: "wifi", value: "off" }, "wifi off chey"), true);
  assert.equal(worksWithoutDesktop("desktop_system", { action: "wifi", value: "off" }, "turn on my wifi"), false);
  for (const [said, action, value] of [["Turn off my laptop's Wi-Fi please", "wifi", "off"], ["can you switch bluetooth on for me", "bluetooth", "On"], ["enable wifi", "wifi", "on"], ["disable bluetooth", "bluetooth", "OFF"], ["bluetooth on", "bluetooth", true]]) assert.equal(worksWithoutDesktop("desktop_system", { action, value }, said), true, said);
  assert.equal(worksWithoutDesktop("desktop_system", { action: "wifi", value: "On" }, "wifi off"), false);
  assert.equal(worksWithoutDesktop("desktop_system", { action: "wifi" }, "turn off wifi"), false);
  for (const said of ["why is my wifi slow?", "why is my wifi off", "add a wifi icon to the navbar", "add a button that turns wifi off", "summarise this Bluetooth article", "don't turn off bluetooth or wifi", "read this page about switching off bluetooth and wifi and tell me what it says",
    "bluetooth mouse keeps turning off", "my wifi keeps turning off", "it turned my wifi off", "wifi won't turn on", "design a wifi off screen", "make the text say wifi off", "steps to turn off wifi", "tv bluetooth off", "notes on bluetooth", "wifi password on router", "turn off wifi and bluetooth headphones page", "yes", ""]) {
    for (const action of ["wifi", "bluetooth"]) for (const value of ["on", "off"]) assert.equal(worksWithoutDesktop("desktop_system", { action, value }, said), false, said);
  }
  for (const name of ["desktop_run", "desktop_read", "desktop_click", "desktop_type", "desktop_key", "desktop_screenshot", "desktop_open_app", "desktop_files", "desktop_open_file", "desktop_clipboard", "desktop_office", "desktop_docker", "desktop_paint"]) assert.equal(worksWithoutDesktop(name, {}, "wifi bluetooth"), false, name);
  for (const said of ["turn off wifi", "lock my pc", "put my pc to sleep", "turn off the screen", "open downloads folder", "open display settings", "clear my reminders"]) {
    const { instant, log } = off({ run: async () => assert.fail("ran") });
    assert.equal((await instant.handle(said, { from: "helios" })).handled, false, said);
    assert.deepEqual(log.sys, [], said);
  }
});

test("a step with a window, the mouse or the keyboard is refused with Desktop off, even one marked free", async () => {
  const { desktop, log } = off();
  await assert.rejects(desktop.launchApp({ name: "Notepad" }), /connector is off/);
  await assert.rejects(desktop.windows(), /stopped|off/i);
  await assert.rejects(desktop.step({ kind: "click", input: true, free: true, details: {}, target: async () => ({}), perform: async () => assert.fail("clicked") }), /connector is off/);
  await assert.rejects(desktop.step({ kind: "system", free: true, details: { line: "x" }, target: async () => ({}), perform: () => desktop._h("click", {}) }), /stopped/i);
  assert.deepEqual(log.calls, []);
});

test("Stop stops this as well, until the user asks for something new", async () => {
  const p = pc({ sys: SYS });
  p.desktop.stop("you pressed Stop");
  assert.equal(p.desktop.enabled, false);
  await assert.rejects(p.desktop.quick.systemTool({ action: "volume", value: "50" }), /pressed Stop/);
  assert.deepEqual(p.log.sys, []);
  for (const said of ["remind me in 5 minutes to call Dad", "what is my ip address", "weather in Delhi"]) {
    const r = await p.instant.handle(said, { from: "helios" });
    assert.equal(r.handled, false, said);
    assert.match(r.note, /pressed Stop/, said);
  }
  assert.equal(p.reminders.list().length, 0);
  p.desktop.asked();
  assert.equal(await p.desktop.quick.systemTool({ action: "volume", value: "50" }), "The volume is now 50%.");
});

test("switching Desktop on takes nothing of this away, and its own rules count again", async () => {
  const p = off();
  await p.instant.handle("volume 50", { from: "chat" });
  p.desktop.enabled = true;
  p.desktop.paused = "you moved the mouse";
  await assert.rejects(p.desktop.quick.systemTool({ action: "volume", value: "10" }), /paused/);
});

test("the system helper doesn't stay behind with Desktop off, but is never cut off while it works", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const p = off();
  let killed = 0;
  p.desktop.system.kill = () => { killed += 1; };
  p.desktop.system.pending = new Map([[1, {}]]);
  p.desktop._rest();
  t.mock.timers.tick(5 * 60000);
  assert.equal(killed, 0);
  p.desktop.system.pending.clear();
  t.mock.timers.tick(5 * 60000);
  assert.equal(killed, 1);
});
