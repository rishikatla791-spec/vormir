/* node --test desktop/test
   Requests that were once read wrongly, and limits that were once missing: each stays here so it can't come back. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { parse } = require("../desk-phrases");
const { sum, convert } = require("../desk-answers");
const { pressable } = require("../desk-match");
const { asked, Recipes } = require("../desk-recipes");
const { Files } = require("../desk-files");
const { pc, NOTEPAD } = require("./pretend-pc");

const onWindows = { skip: process.platform !== "win32" && "Windows only" };
const CTX = { region: "IN", now: new Date(2026, 11, 20, 10, 0), apps: ["Notepad", "Google Chrome", "Firefox", "Microsoft Edge", "VLC media player", "Spotify"], windows: [NOTEPAD] };
const bar = (s) => parse(s, { ...CTX, front: true });
const chat = (s) => parse(s, { ...CTX, front: false });
const nothing = (read, list) => { for (const s of list) assert.equal(read(s), null, s); };

test("the name of a thing is never sent as the message", () => {
  for (const thing of ["resume", "my cv", "invoice", "pic", "selfie", "ticket", "details", "number", "otp", "money", "docs", "excel", "voice note", "clipboard", "your address", "our address", "everything", "all", "these", "same", "previous", "last one", "c:\\users\\me\\a.txt", "report.pdf", "say hi"]) {
    assert.equal(bar(`send ${thing} to 9876543210 on whatsapp`), null, thing);
  }
  nothing(bar, ["whatsapp 9876543210 say hello", "type your name", "type date", "type today's date", "type time"]);
  assert.equal(bar("send good morning to 9876543210 on whatsapp")[0].text, "good morning");
  assert.equal(bar('send "resume" to 9876543210 on whatsapp')[0].text, "resume");
});

test("what to do after typing is not typed", () => {
  nothing(bar, ["type hello then enter", "type hello and enter", "type hello then submit", "type hello followed by enter", "type hello and tab", "type hello, enter", "type hello thrice", "type hello a few times", "type hello slowly"]);
  assert.equal(bar("type hello world")[0].text, "hello world");
});

test("a conversation is not a request", () => {
  nothing(chat, ["Note: I changed the config, please update the README to match.", "note: the build fails on windows. can you fix it?", "play around with react", "play with fire", "play rock paper scissors", "play the role of a doctor", "play a character",
    "play 20 questions", "play devil's advocate", "play dumb", "play nice", "play back the logs", "navigate to the settings page", "navigate to src/components", "navigate to localhost:3000", "directions for use", "directions for the build",
    "install react", "install lodash", "install node", "update figma"]);
  nothing(bar, ["add a task to my notes", "add a new item to the notes"]);
  assert.equal(chat("take a note: buy milk")[0].text, "buy milk");
  assert.equal(bar("note: buy milk")[0].text, "buy milk");
  assert.equal(chat("play believer")[0].query, "believer");
});

test("when, how often and where are never dropped or searched for", () => {
  nothing(bar, ["play believer in 10 minutes", "play believer at 5 pm", "play believer tomorrow", "play believer for 10 minutes", "play believer twice", "play believer and shuffle", "play believer on repeat", "search cats in 5 minutes", "google cats at 5 pm",
    "search for cats tomorrow", "google cats later", "search cats twice", "search cats 3 times", "search for jobs and apply", "play stranger things on netflix", "play believer on vlc", "play movie.mp4 in vlc", "open vlc and play movie.mp4", "open netflix and play stranger things",
    "open vlc and play believer", "open firefox and search cats", "open edge and search cats", "directions to charminar from here", "directions to hyderabad and back", "what time is it in delhi tomorrow"]);
  assert.deepEqual(bar("open spotify and play believer"), [{ do: "play", query: "believer", on: "spotify" }]);
  assert.equal(bar("google how to boil eggs in 5 minutes")[0].do, "search");
});

test("a title keeps its last words", () => {
  nothing(bar, ["play thank you", "play can't stop me now", "play love me now", "play do it for me", "play right now", "play now"]);
  assert.equal(bar('play "can\'t stop me now"')[0].query, "can't stop me now");
  assert.equal(bar("play believer please")[0].query, "believer");
});

test("a button has to be named, and one that can't be undone by its whole name", () => {
  nothing(bar, ["check the box", "check the option", "turn off the switch", "turn on the toggle", "type hello in the box", "type hello in the field", "tick the box", "tick the checkbox", "tick everything", "click the box", "click the button", "click the icon", "click the x"]);
  const button = (name) => [{ id: 1, role: "button", name, bounds: [0, 0, 9, 9] }];
  for (const [want, name] of [["delete", "Delete all history"], ["yes", "Yes, delete everything"], ["reply", "Reply all"], ["pay", "Pay now"], ["send", "Send feedback"], ["save", "Save as template"]]) {
    assert.throws(() => pressable(button(name), { name: want }), (err) => err.missing === true && err.message.includes(name), want);
    assert.equal(pressable(button(name), { name }).id, 1);
  }
  assert.throws(() => pressable([{ id: 2, role: "text", name: "Click here to send all", bounds: [0, 0, 9, 9] }], { name: "send" }));
  assert.equal(pressable(button("Settings and more"), { name: "settings" }).id, 1);
});

test("other misreads", () => {
  nothing(bar, ["save and close notepad", "save it and close notepad", "install vlc and open it", "install vlc and chrome", "install -v", "press ctrl+alt+delete", "what is the meaning of life"]);
  assert.equal(new Date(bar("what day was 19 december")[0].date).getFullYear(), 2026);
  assert.equal(new Date(bar("what day was 15 august")[0].date).getFullYear(), 2026);
  assert.equal(new Date(bar("what day was christmas")[0].date).getFullYear(), 2025);
  assert.equal(new Date(bar("what day is 15 august")[0].date).getFullYear(), 2027);
});

test("sums are exact, or not answered", () => {
  assert.equal(sum("12345678901234 + 1"), 12345678901235);
  assert.equal(sum("999999999999 * 1000 + 7"), 999999999999007);
  assert.equal(sum("100000000 * 100000 + 1"), 10000000000001);
  assert.equal(sum("0.1 + 0.2"), 0.3);
  assert.equal(sum("1,00,000 + 1"), 100001);
  assert.equal(sum("1,000,000 + 1"), 1000001);
  assert.equal(sum("square root of 144"), 12);
  for (const s of ["1,50 + 2", "12,34 + 1", "3,14 * 2", "100,00 + 1", "r 16", "2 + r 9", "98765-43210"]) assert.equal(sum(s), null, s);
  assert.equal(convert("1,50 km in miles"), null);
});

test("a reminder days away says which day", async () => {
  const p = pc();
  const far = await p.instant.handle("remind me to stretch in 100 hours");
  assert.doesNotMatch(far.reply, /tomorrow/);
  assert.doesNotMatch((await p.instant.handle("show my reminders")).reply, /Tomorrow/);
  p.reminders.clear();
});

test("routines: only in quotes in a chat, and a bad name is said plainly", async () => {
  for (const s of ["when i say hello, reply in french", "if i say stop, stop", "when i type npm start, run the dev server and open the browser"]) assert.equal(asked(s, { loose: false }), null, s);
  const p = pc();
  assert.equal((await p.instant.handle("when i say hello, reply in french", { from: "chat" })).handled, false);
  assert.match((await p.instant.handle('when i say "i am done with this project for today and tired", mute')).reply, /up to 8 words/);
});

/* --- limits --- */
test("Helios can't install, shut down, force close, zip or sort through the instant requests", async () => {
  const ran = [], p = pc({ run: async (...a) => { ran.push(a); return ""; } });
  for (const said of ["install anydesk", "shut down my pc", "restart my pc in 5 minutes", "force close notepad", "zip the report folder", "unzip report.zip", "tidy my downloads", "put my pc to sleep", "turn off the screen", "mute and shut down my pc"]) {
    const r = await p.instant.handle(said, { from: "helios" });
    assert.equal(r.handled, false, said);
    assert.match(r.note, /only when the user types it/, said);
  }
  assert.deepEqual([ran, p.log.sys, p.instant.going], [[], [], undefined]);
});

test("a shutdown is never sooner than it says, stops with Stop, and says what it replaces", async () => {
  const ran = [], told = [], p = pc({ run: async (file) => { ran.push(file); }, notify: (t) => told.push(t) });
  assert.match((await p.instant.handle("shut down my pc in 600 hours")).reply, /next 24 hours/);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual([ran, p.instant.going], [[], undefined]);
  await p.instant.handle("shut down my pc in 2 hours");
  assert.match((await p.instant.handle("restart my pc in 3 hours")).reply, /instead of/);
  p.instant.halt();
  assert.equal(p.instant.going, null);
  assert.match(told[0], /won't restart/);
  // Switched off meanwhile: the countdown does nothing.
  const off = pc({ run: async (file) => { ran.push(file); }, notify: (t) => told.push(t) });
  off.instant.now = () => new Date(Date.now() + 29980);
  await off.instant.DO.power.call(off.instant, { action: "shut down", at: Date.now() + 30000 });
  off.desktop.enabled = false;
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(ran, []);
  assert.match(told[1], /couldn't shut down/);
});

test("a message that may have gone is never handed on", async () => {
  const p = pc();
  const read = { window: NOTEPAD, elements: [{ id: 1, role: "button", name: "Send" }, { id: 2, role: "edit", name: "Type a message" }] };
  p.instant.quick.whatsapp = async () => ({ ready: true, chat: "Me", window: { handle: 5 }, read });
  p.desktop.act = async () => ({});
  p.desktop.read = async () => { throw new Error("the window closed"); };
  const r = await p.instant.handle("send good morning to 9876543210 on whatsapp");
  assert.equal(r.handled, true);
  assert.match(r.reply, /may have gone/);
});

test("what may be learned: nothing that sends, installs, allows or leaves the app", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vx-lim-")), "r.json"), end = { do: "expect", text: "Done" }, open = { do: "open_app", name: "Viber" };
  const learn = (steps, request = "play lofi on viber", blanks = []) => { const r = new Recipes({ file: () => file }); r.begin(request); return r.learn(steps, blanks); };
  for (const steps of [
    [open, { do: "type", text: "lofi" }, { do: "key", keys: "enter" }, end], [{ do: "press", name: "Message", app: "Telegram Desktop" }, { do: "type", text: "lofi" }, { do: "key", keys: "return" }, end],
    [open, { do: "press", name: "Install update" }, end], [open, { do: "press", name: "Allow" }, end], [open, { do: "press", name: "Yes, uninstall" }, end], [open, { do: "key", keys: "win+r" }, end], [open, { do: "key", keys: "alt+f4" }, end],
    [{ do: "system", action: "wifi", value: "off" }, end], [{ do: "open_file", path: "Downloads\\a.html" }, end], [open, { do: "fill", name: "Title", text: "lofi", submit: true }, end], [open, { do: "fill", name: "Search or message bob", text: "lofi", submit: true }, end], [open, { do: "press", role: "button" }, end]]) assert.throws(() => learn(steps), undefined, JSON.stringify(steps));
  const ok = [open, { do: "fill", name: "Search", text: "lofi", submit: true }, end];
  learn(ok);
  const r = new Recipes({ file: () => file });
  assert.equal(r.find("play lofi on viber").steps.length, 3);
  // One request, kept once.
  r.begin("play lofi on viber"); r.learn(ok);
  assert.throws(() => r.learn(ok), /whole of one request/);
});

test("a blank takes the user's words as they are, and a file that was changed is checked again", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vx-lim-")), "r.json"), r = new Recipes({ file: () => file });
  r.begin("look up chess in the store");
  r.learn([{ do: "open_app", name: "Store" }, { do: "fill", name: "search", text: "chess", submit: true }, { do: "expect", text: "Results for chess" }], ["chess"]);
  assert.equal(r.find("look up $& $$ in the store").steps[1].text, "$& $$");
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  saved.learned.push({ request: "say hi", blanks: [], fails: 0, steps: [{ do: "files", action: "delete", path: "Documents" }] }, { request: "greet", blanks: [], fails: 0, steps: [{ do: "open_app", name: "X" }, { do: "press", name: "Send" }, { do: "expect", text: "a" }] });
  fs.writeFileSync(file, JSON.stringify(saved));
  assert.equal(new Recipes({ file: () => file }).list().length, 1);
  fs.writeFileSync(file, "{broken");
  const told = console.error;
  console.error = () => {};
  try { assert.equal(new Recipes({ file: () => file }).list().length, 0); } finally { console.error = told; }
  assert.equal(fs.readFileSync(`${file}.bad`, "utf8"), "{broken");
});

/** A home folder of its own, outside AppData, which is off limits. */
function folders(t) {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".vormir-test-")));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const places = { home, ...Object.fromEntries(["Desktop", "Documents", "Downloads", "Pictures", "Music", "Videos"].map((n) => [n.toLowerCase(), path.join(home, n)])) };
  for (const p of Object.values(places)) fs.mkdirSync(p, { recursive: true });
  return { home, files: new Files({ places, trash: async () => { throw new Error("nothing may be deleted"); } }) };
}

test("zips: keys stay out, the download mark stays on, and links or climbing paths are refused", onWindows, async (t) => {
  const { home, files } = folders(t);
  const put = (p, text = "x") => { const at = path.join(home, p); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); return at; };
  const run = (file, args, { timeout, signal } = {}) => new Promise((done, no) => { execFile(file, args, { timeout, signal, windowsHide: true }, (err, out) => (err ? no(err) : done(out))); });
  const p = pc({ files, run });
  for (const d of ["Desktop", "Documents", "Downloads"]) fs.mkdirSync(path.join(home, d), { recursive: true });
  put("Desktop\\my [app]\\index.js"); put("Desktop\\my [app]\\.env", "KEY=1"); put("Desktop\\my [app]\\sub\\keys[1].pem", "k");
  assert.match((await p.instant.handle("zip the my [app] folder on desktop")).reply, /2 files with keys or sign-ins were left out/);
  const zip = path.join(home, "Desktop\\my [app].zip"), tar = path.join(process.env.SystemRoot, "System32\\tar.exe");
  assert.doesNotMatch(await run(tar, ["-tf", zip]), /\.env|\.pem/);

  fs.renameSync(zip, path.join(home, "Downloads\\got.zip"));
  fs.writeFileSync(path.join(home, "Downloads\\got.zip:Zone.Identifier"), "[ZoneTransfer]\r\nZoneId=3\r\n");
  assert.match((await p.instant.handle("unzip got.zip in downloads")).reply, /^Unzipped/);
  assert.match(fs.readFileSync(path.join(home, "Downloads\\got\\my [app]\\index.js:Zone.Identifier"), "utf8"), /ZoneId=3/);

  for (const [name, line] of [["climb", "-rw-rw-rw-  0 0      0           2 Dec 20 01:09 ../../evil.bat"], ["link", "lrwxrwxrwx  0 0      0           0 Dec 20 01:09 a -> C:/Windows"], ["stream", "-rw-rw-rw-  0 0      0           2 Dec 20 01:09 a.txt:b"],
    ["bomb", "-rw-rw-rw-  0 0      0  99999999999 Dec 20 01:09 a.txt"], ["odd", "what is this"]]) {
    const ran = [], fake = pc({ files, run: async (f, a) => { ran.push(a[0]); return `${line}\n`; } });
    put(`Downloads\\${name}.zip`);
    assert.equal((await fake.instant.handle(`unzip ${name}.zip in downloads`)).handled, false, name);
    assert.deepEqual(ran, ["-tvf"], name);
    assert.equal(fs.existsSync(path.join(home, "Downloads", name)), false, name);
  }
  await assert.rejects(files.write("Downloads\\made.zip", "PK"), /archive/);
  put("Downloads\\made.txt", "PK");
  await assert.rejects(files.move("Downloads\\made.txt", "Downloads\\made.zip"), /archive/);
  // One that tar didn't leave out: no zip is kept.
  const leaky = pc({ files, run: async (f, a) => { if (a[0] === "-a") fs.writeFileSync(a[3], "zip"); return a[0] === "-tf" ? "./my [app]/.env\r\n" : ""; } });
  assert.match((await leaky.instant.handle("zip the my [app] folder on desktop")).note, /wasn't zipped/);
  assert.equal(fs.existsSync(zip), false);
});

test("sorting: the notes stay where they are, and each sort can be undone", onWindows, async (t) => {
  const { home, files } = folders(t);
  const put = (p) => { const at = path.join(home, p); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, "x"); return at; };
  const p = pc({ files }), say = async (s) => (await p.instant.handle(s)).reply;
  const notes = put("Documents\\Vormir notes.txt"), pic = put("Documents\\a.png"), song = put("Downloads\\b.mp3");
  await say("tidy my documents");
  assert.deepEqual([fs.existsSync(notes), fs.existsSync(pic)], [true, false]);
  await say("tidy my downloads");
  assert.equal(fs.existsSync(song), false);
  assert.match(await say("undo the tidy"), /Put 1 file back.*again/);
  assert.deepEqual([fs.existsSync(song), fs.existsSync(pic)], [true, false]);
  await say("undo the tidy");
  assert.equal(fs.existsSync(pic), true);
});

test("the volume, the way people say it", () => {
  const bar = { apps: [], windows: [], region: "IN", front: true, now: new Date(2026, 11, 20, 14) };
  for (const [said, value] of Object.entries({ "Make my volume to 50.": "50", "make the volume 50": "50", "keep the volume at 30": "30", "bring the volume down to 20": "20", "turn my volume up to 80 percent": "80" })) assert.deepEqual(parse(said, bar), [{ do: "volume", value }], said);
  assert.deepEqual(parse("make brightness 70", bar), [{ do: "brightness", value: "70" }]);
  // Down 20, or down to 20? Out of range? Not guessed.
  for (const said of ["bring the volume down 20", "make the volume 500", "make my volume to 50 if it is loud", "make a volume 50 mixer"]) assert.notDeepEqual((parse(said, bar) || [{}])[0].do, "volume", said);
});
