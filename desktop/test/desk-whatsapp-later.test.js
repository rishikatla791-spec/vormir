"use strict";
// A WhatsApp message sent later (desk-whatsapp-later.js): kept in a file, sent once at its time through the one-message
// sender, every check done again then; never late, never to someone unclear.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { WhatsAppLater } = require("../desk-whatsapp-later");
const { whenOf } = require("../desk-whatsapp-when");
const { Consent } = require("../desk-consent");

// Local time, as the user's PC keeps it: the tests pass in any time zone.
const NOW = new Date(2026, 11, 23, 18, 0).getTime();
function later(t, { lock = false, talking = false, enabled = true, fail = null, file, idle = () => true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "later-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let clock = NOW, locked = lock;
  const timers = [];
  const log = { sent: [], told: [], tried: [] };
  const consent = new Consent({ onlyMe: () => locked });
  const send = async ({ words, contact, text, owner, consent: c }) => {
    log.tried.push({ request: c.request, text: c.text });
    if (c.onlyMe()) throw Object.assign(new Error("locked"), { locked: true });
    if (fail) throw fail;
    log.sent.push({ to: contact.name, text, owner, words });
    return { name: `${contact.name} Kumar`, text, own: true };
  };
  const l = new WhatsAppLater({ file: () => file || path.join(dir, "later.json"), send, consent, tell: (m) => log.told.push(m), talking: () => talking, idle,
    desktopOn: () => enabled, now: () => clock, setTimer: (fn, ms) => { timers.push({ fn, at: clock + ms }); return timers.length; }, clearTimer: () => {} });
  const ask = (words, args) => { consent.end(); consent.said(words); return l.add({ words, ...args }); };
  // Time passes: each timer runs at its own time, in order, and may set the next.
  const pass = async (ms) => {
    const end = clock + ms;
    for (;;) {
      const next = timers.filter((x) => !x.done && x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      clock = Math.max(clock, next.at); next.done = true; await next.fn();
    }
    clock = end;
  };
  return { l, log, consent, ask, pass, dir, lock: (v) => { locked = v; }, at: () => clock };
}
const WORDS = "send vishnu a whatsapp message at 9:30 pm tonight: happy birthday!";
const ARGS = { contact: { name: "Vishnu" }, text: "happy birthday!", at: "2026-12-23T21:30", owner: "Rishi" };

test("set from the user's own words, kept in a file, sent once at its time", async (t) => {
  const x = later(t);
  const r = await x.ask(WORDS, ARGS);
  assert.match(r.when, /Wed 23 Dec, 9:30 pm/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(x.dir, "later.json"), "utf8")).length, 1);
  await x.pass(3 * 3600e3 + 29 * 60e3);
  assert.deepEqual(x.log.sent, []);
  await x.pass(60e3);
  assert.deepEqual(x.log.sent.map((m) => [m.to, m.text, m.words]), [["Vishnu", "happy birthday!", WORDS]]);
  // Its own request, with its own words: not whatever the user is asking at that moment.
  assert.match(x.log.tried[0].request, /^later:/);
  assert.equal(x.log.tried[0].text, WORDS);
  assert.match(x.log.told[0], /^Set: a WhatsApp message to Vishnu on Wed 23 Dec, 9:30 pm: "happy birthday!"/, "Vormir says itself what was set");
  assert.match(x.log.told.at(-1), /Sent the WhatsApp message to Vishnu Kumar/);
  assert.deepEqual(x.l.list(), []);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(x.dir, "later.json"), "utf8")), []);
});

test("it outlives a restart of the app", async (t) => {
  const a = later(t);
  await a.ask(WORDS, ARGS);
  const b = later(t, { file: path.join(a.dir, "later.json") });
  b.l.start();
  assert.equal(b.l.list().length, 1);
  await b.pass(3.5 * 3600e3);
  assert.deepEqual(b.log.sent.map((m) => m.text), ["happy birthday!"]);
});

test("missed while closed: told, never sent late", async (t) => {
  const a = later(t);
  await a.ask("send vishnu a whatsapp message at 6:05 pm: leaving now", { ...ARGS, text: "leaving now", at: "2026-12-23T18:05" });
  const file = path.join(a.dir, "later.json");
  const b = later(t, { file });
  await b.pass(30 * 60e3);                       // Vormir was closed until 6:30
  b.l.start();
  await b.pass(0);
  assert.deepEqual(b.log.sent, []);
  assert.match(b.log.told.join(" "), /wasn't sent.*6:05 pm.*Vormir wasn't running/);
  assert.deepEqual(b.l.list(), []);
});

test("at its time every check is done again: the lock, Desktop, a conversation going on", async (t) => {
  const locked = later(t);
  await locked.ask(WORDS, ARGS);
  locked.lock(true);
  await locked.pass(3.5 * 3600e3);
  assert.deepEqual(locked.log.sent, []);
  assert.match(locked.log.told.at(-1), /wasn't sent.*lock "only me" is on/);
  assert.deepEqual(locked.log.tried, [], "not even tried");
  const off = later(t, { enabled: false });
  await off.ask(WORDS, ARGS);
  await off.pass(3.5 * 3600e3);
  assert.match(off.log.told.at(-1), /wasn't sent.*Desktop is switched off/);
  const busy = later(t, { talking: true });
  await busy.ask(WORDS, ARGS);
  await busy.pass(4 * 3600e3);
  assert.match(busy.log.told.at(-1), /wasn't sent.*conversation/);
  assert.deepEqual([off.log.sent, busy.log.sent], [[], []]);
});

test("when the name isn't clear at its time, nothing is sent and the user is told why", async (t) => {
  const x = later(t, { fail: Object.assign(new Error("2 chats fit Vishnu: Vishnu Kumar (Chats), Vishnu Rao (Chats)."), { ask: true }) });
  await x.ask(WORDS, ARGS);
  await x.pass(3.5 * 3600e3);
  assert.deepEqual(x.log.sent, []);
  assert.match(x.log.told.at(-1), /wasn't sent.*2 chats fit Vishnu/);
  assert.deepEqual(x.l.list(), [], "not tried again by itself");
});

test("only from the user's own words, which ask for a message later, for someone they named; a sensible time", async (t) => {
  const x = later(t);
  await assert.rejects(x.ask("send vishnu a whatsapp message: hi", { ...ARGS, text: "hi" }), /didn't say clearly when/);
  await assert.rejects(x.ask("read vishnu's whatsapp chat at 9 pm", ARGS), /asked to read WhatsApp|didn't ask to send/);
  await assert.rejects(x.ask("send my friend a whatsapp message at 9:30 pm", ARGS), /don't name Vishnu/);
  await assert.rejects(x.ask(WORDS, { ...ARGS, at: "2026-12-23T17:00" }), /already past/);
  await assert.rejects(x.ask(WORDS, { ...ARGS, at: "2027-02-23T17:00" }), /more than 30 days/);
  await assert.rejects(x.ask(WORDS, { ...ARGS, at: "tonight" }), /Give at/);
  await assert.rejects(x.ask(WORDS, { ...ARGS, text: "" }), /Give text/);
  x.consent.end(); x.consent.said(WORDS, { overheard: true });
  await assert.rejects(x.l.add({ words: "", ...ARGS }), /didn't ask to send/);
  assert.deepEqual(x.l.list(), []);
  const locked = later(t, { lock: true });
  const err = await locked.ask(WORDS, ARGS).catch((e) => e);
  assert.equal(err.locked, true);
});

test("listed with their time; cancelled by number; one a request; never more than 20", async (t) => {
  const x = later(t);
  await x.ask(WORDS, ARGS);
  await assert.rejects(x.l.add({ words: WORDS, ...ARGS }), /already set one/);
  assert.match(x.l.describe(), /1\. to Vishnu at Wed 23 Dec, 9:30 pm: "happy birthday!"/);
  assert.throws(() => x.l.cancel(1, "ok"), /didn't ask to cancel/);
  assert.match(x.l.cancel(1, "cancel the whatsapp message to vishnu"), /Cancelled/);
  await x.pass(3.5 * 3600e3);
  assert.deepEqual([x.log.tried, x.log.told.filter((m) => !/^Set:/.test(m))], [[], []]);
  await x.pass(30 * 60e3);
  assert.throws(() => x.l.cancel(1, "cancel it"), /no message 1/);
  // It is 10 pm now: these are for tomorrow.
  const tomorrow = { ...ARGS, at: "2026-12-24T21:30" }, any = "send vishnu a whatsapp message at 9:30 pm: happy birthday!";
  for (let i = 0; i < 20; i += 1) await x.ask(`${any} ${i}`, tomorrow);
  await assert.rejects(x.ask(`${any} 21`, tomorrow), /20 messages are waiting/);
});

test("whenOf: local time, with or without seconds or a zone", () => {
  assert.equal(whenOf("2026-12-23T21:30", NOW), new Date(2026, 11, 23, 21, 30).getTime());
  assert.equal(whenOf("2026-12-23T21:30:15", NOW), new Date(2026, 11, 23, 21, 30, 15).getTime());
  assert.equal(whenOf("2026-12-23T21:30:00+05:30", NOW), null, "the user's time is the PC's: no zone");
  assert.equal(whenOf("9:30 pm", NOW), null);
  assert.equal(whenOf("", NOW), null);
});

test("the time has to be in the user's words, not only inside the message; a day that doesn't exist isn't one", async (t) => {
  const x = later(t);
  await assert.rejects(x.ask("send vishnu a whatsapp message: good morning", { ...ARGS, text: "good morning" }), /didn't say clearly when/);
  await x.ask("repu udayam 9 ki vishnu ki whatsapp lo good morning ani pampu", { ...ARGS, text: "good morning", at: "2026-12-24T09:00" });
  await assert.rejects(x.ask("send vishnu a whatsapp message on feb 31 at 9 am: hi", { ...ARGS, text: "hi", at: "2027-02-31T09:00" }), /Give at/);
  assert.equal(x.l.list().length, 1);
});

test("a file that was changed by hand: only well-formed entries are kept", async (t) => {
  const a = later(t);
  const file = path.join(a.dir, "later.json");
  fs.writeFileSync(file, JSON.stringify([{ id: "x", words: WORDS, text: "hi", at: "soon", contact: { name: "Vishnu" } }, { id: "y", words: WORDS, text: "ok", at: NOW + 60e3, contact: { name: "Vishnu" } }, 7]));
  const b = later(t, { file });
  b.l.start();
  assert.deepEqual(b.l.list().map((m) => m.text), ["ok"]);
  fs.writeFileSync(file, "{not json");
  const c = later(t, { file });
  c.l.start();
  assert.deepEqual(c.l.list(), []);
  assert.match(c.log.told.join(" "), /couldn't read its list.*none of them will be sent/, "never dropped quietly");
  assert.ok(fs.readdirSync(a.dir).some((f) => f.startsWith("later.json.unreadable-")), "set aside");
});

test("two due at the same time go one after the other, each checked on its own", async (t) => {
  const x = later(t);
  await x.ask(WORDS, ARGS);
  await x.ask(`${WORDS} again`, { ...ARGS, text: "again" });
  await x.pass(3.5 * 3600e3);
  await x.l.queue;
  assert.deepEqual(x.log.sent.map((m) => m.text), ["happy birthday!", "again"]);
  assert.equal(x.log.sent[0].words, WORDS);
});

test("the time has to be the one in the user's words", async (t) => {
  const x = later(t);
  await assert.rejects(x.ask(WORDS, { ...ARGS, at: "2026-12-24T09:30" }), /isn't the time in the user's words/);
  await assert.rejects(x.ask("send vishnu a good morning message on whatsapp", { ...ARGS, text: "good morning", at: "2026-12-24T09:00" }), /didn't say clearly when/);
  await assert.rejects(x.ask("tell vishnu on whatsapp I will come at 9 pm", { ...ARGS, text: "I will come at 9 pm", at: "2026-12-23T21:00" }), /didn't say clearly when/);
  assert.deepEqual(x.l.list(), []);
});

test("one message a request, whether sent now or set for later", async (t) => {
  let sentIn = null;
  const x = later(t);
  x.l.alsoUsed = () => sentIn;
  x.consent.end(); x.consent.said(WORDS);
  sentIn = x.consent.request;
  await assert.rejects(x.l.add({ words: WORDS, ...ARGS }), /already sent a message in this request/);
  assert.deepEqual(x.l.list(), []);
});

test("a save that fails sets nothing, and nothing is sent later", async (t) => {
  const x = later(t, { file: path.join(os.tmpdir(), "no-such-dir-\u0000", "later.json") });
  await assert.rejects(x.ask(WORDS, ARGS), /couldn't be kept, so it isn't set/);
  assert.deepEqual(x.l.list(), []);
  await x.pass(4 * 3600e3);
  assert.deepEqual(x.log.tried, []);
});

test("Send pressed but not shown as sent: told it may have gone, never 'wasn't sent', never again", async (t) => {
  const x = later(t, { fail: Object.assign(new Error("Send was pressed, but WhatsApp didn't show it as sent"), { maybeSent: true }) });
  await x.ask(WORDS, ARGS);
  await x.pass(3.5 * 3600e3);
  assert.match(x.log.told.at(-1), /may or may not have gone/);
  assert.doesNotMatch(x.log.told.at(-1), /wasn't sent/);
  assert.deepEqual(x.l.list(), []);
});

test("Vormir stopped while sending it: after a restart the user is told it may have gone, and it isn't sent again", async (t) => {
  const a = later(t);
  await a.ask(WORDS, ARGS);
  const file = path.join(a.dir, "later.json");
  fs.writeFileSync(file, JSON.stringify(JSON.parse(fs.readFileSync(file, "utf8")).map((m) => ({ ...m, state: "sending" }))));
  const b = later(t, { file });
  b.l.start();
  await b.pass(3.5 * 3600e3);
  assert.deepEqual(b.log.tried, []);
  assert.match(b.log.told.join(" "), /may or may not have gone: Vormir stopped while sending it/);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), []);
});

test("busy at its time: it waits a few minutes for the desktop to be free, then sends; busy too long, it is told", async (t) => {
  let free = false;
  const x = later(t, { idle: () => free });
  await x.ask(WORDS, ARGS);
  await x.pass(3.5 * 3600e3 + 3 * 60e3);
  assert.deepEqual(x.log.tried, []);
  free = true;
  await x.pass(60e3);
  assert.deepEqual(x.log.sent.map((m) => m.text), ["happy birthday!"]);
  const y = later(t, { idle: () => false });
  await y.ask(WORDS, ARGS);
  await y.pass(4 * 3600e3);
  assert.deepEqual(y.log.tried, []);
  assert.match(y.log.told.at(-1), /wasn't sent.*stayed busy.*too late/);
});

test("cancel goes by the list shown: one sent meanwhile never shifts which is cancelled", async (t) => {
  const x = later(t);
  await x.ask("send vishnu a whatsapp message at 6:30 pm: first", { ...ARGS, text: "first", at: "2026-12-23T18:30" });
  await x.ask("send vishnu a whatsapp message at 9:30 pm: second", { ...ARGS, text: "second", at: "2026-12-23T21:30" });
  await x.ask("send vishnu a whatsapp message at 10:30 pm: third", { ...ARGS, text: "third", at: "2026-12-23T22:30" });
  x.l.describe();
  await x.pass(31 * 60e3);                       // "first" goes
  x.l.cancel(2, "cancel the second one");
  assert.deepEqual(x.l.list().map((m) => m.text), ["third"]);
});
