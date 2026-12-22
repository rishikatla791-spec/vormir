"use strict";
// A conversation on WhatsApp on the user's own desktop (desk-talk-here.js), with a pretended WhatsApp: nothing is sent.
const test = require("node:test");
const assert = require("node:assert/strict");
const { TalkHere } = require("../desk-talk-here");
const { Consent } = require("../desk-consent");

const WIN = { handle: 5, app: "WhatsApp.exe", appName: "WhatsApp", title: "WhatsApp", minimized: false, bounds: [0, 0, 800, 800] };
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function here(t, { own = true, open = true } = {}) {
  const chat = { own, open, draft: "", typing: false, selected: false, sent: [], messages: [{ from: "You", time: "01:00", media: false, text: "Your name" }] };
  const log = { said: [], halted: [], told: [], lines: [], opened: [] };
  const helper = { call: async (op) => {
    if (op === "windows") return chat.open ? [WIN] : [];
    if (op === "chat_read") return { open: true, own: chat.own, to: "Type a message to +91 98765 43210", draft: chat.draft, messages: [...chat.messages] };
    if (op === "at") return null;
    if (op === "foreground") return chat.front || WIN;
    throw new Error(`no ${op}`);
  } };
  const desktop = {
    enabled: true, paused: null, halted: false, thinking: false,
    say: (line) => log.lines.push(line),
    read: async () => ({ elements: [{ id: 2, role: "edit", name: "Type a message to +91 98765 43210", bounds: [100, 750, 400, 24] }, { id: 3, role: "button", name: "Send", bounds: [520, 750, 24, 24] }] }),
    window: async () => ({}),
    act: async ({ element_id: id }) => {
      if (id === 2) chat.typing = true;
      if (id === 3) { chat.sent.push(chat.draft); chat.messages = [...chat.messages, { from: "You", time: "01:02", media: false, text: chat.draft }]; chat.draft = ""; }
      return {};
    },
    key: async ({ keys }) => { if (keys === "ctrl+a" && chat.typing) chat.selected = true; return {}; },
    type: async ({ text }) => { chat.draft = chat.selected ? text : chat.draft + text; chat.selected = false; return {}; },
  };
  const quick = { whatsapp: async ({ phone }) => { log.opened.push(phone); chat.open = true; chat.own = true; return ""; } };
  const consent = new Consent({ onlyMe: () => true });
  const h = new TalkHere({ desktop, helper, quick, consent, say: (m) => log.said.push(m), halt: (q) => log.halted.push(q), notify: (n) => log.told.push(n), beginMs: 1e6, thinkMs: 1e6 });
  h.talk.every = 1e6; h.talk.more = 0;
  t.after(() => h.talk.stop());
  const write = (text, time = "01:05") => { chat.messages = [...chat.messages, { from: "You", time, media: false, text }]; };
  return { h, chat, log, desktop, consent, write };
}

test("what the user writes on WhatsApp goes to the chat in Vormir, and Helios's answer is sent back there", async (t) => {
  const { h, chat, log, consent, write } = here(t);
  const state = await h.start({ chatId: 7, words: "open whatsapp, msg to myself hiii and wait for my response and then give the reply" });
  assert.match(state.to, /\+91 98765 43210/);
  assert.equal(log.lines.at(-1), "Chatting with you on WhatsApp. Write stop there to end it.");
  write("how are you?");
  const looking = h.talk.look();
  await tick(5);
  assert.deepEqual(log.said.map((m) => [m.chatId, m.text]), [[7, "how are you?"]]);
  // What is written there may ask Helios for things, but allows no sending to others.
  assert.equal(consent.wish.overheard, "whatsapp");
  assert.equal(consent.wish.send, false);
  h.began({ id: log.said[0].id, chatId: 7, queryId: "q1" });
  h.turn(7, "q1", "done", "**Good**, and you?");
  await looking;
  assert.deepEqual(chat.sent, ["Good, and you?"]);
  // And the next message too: it doesn't stop after one answer.
  write("fine, thanks", "01:06");
  const again = h.talk.look();
  await tick(5);
  h.began({ id: log.said[1].id, chatId: 7, queryId: "q2" });
  h.turn(7, "q2", "done", "Glad to hear it!");
  await again;
  assert.deepEqual(chat.sent, ["Good, and you?", "Glad to hear it!"]);
  assert.equal(h.on, true);
});

test("it begins only when the user's own words in Vormir ask for it, in their own chat, with Desktop on", async (t) => {
  for (const words of ["open whatsapp", "chat with me", "don't chat with me on whatsapp"]) await assert.rejects(here(t).h.start({ chatId: 7, words }), /didn't ask for a conversation/, words);
  await assert.rejects(here(t).h.start({ chatId: 7, words: "chat with me on whatsapp", overheard: true }), /didn't ask/);
  await assert.rejects(here(t, { own: false }).h.start({ chatId: 7, words: "chat with sam on whatsapp" }), /never with other people/);
  await assert.rejects(here(t).h.start({ chatId: null, words: "chat with me on whatsapp" }), /which of its chats/);
  const off = here(t);
  off.desktop.enabled = false;
  await assert.rejects(off.h.start({ chatId: 7, words: "chat with me on whatsapp" }), /Desktop is switched off/);
});

test("with another chat open, the user's own is opened by their number first", async (t) => {
  const { h, log } = here(t, { own: false });
  await h.start({ chatId: 7, words: "talk to me on whatsapp", phone: "9876543210" });
  assert.deepEqual(log.opened, ["919876543210"]);
  assert.equal(h.on, true);
});

test("it waits while Helios works on something else here, and ends when Desktop is switched off", async (t) => {
  const { h, log, desktop, write } = here(t);
  await h.start({ chatId: 7, words: "chat with me on whatsapp" });
  write("hello");
  desktop.thinking = true;
  await h.talk.look();
  assert.equal(log.said.length, 0);
  desktop.thinking = false;
  desktop.enabled = false;
  await h.talk.look();
  assert.equal(h.on, false);
  assert.equal(log.said.length, 0);
  assert.match(log.told.at(-1).body, /Desktop was switched off/);
});

test("an answer that is done before the page said it was sent is still the answer", async (t) => {
  const { h, chat, log, write } = here(t);
  await h.start({ chatId: 7, words: "chat with me on whatsapp" });
  write("quick one");
  const looking = h.talk.look();
  await tick(5);
  h.turn(7, "q9", "done", "Here you go");
  h.began({ id: log.said[0].id, chatId: 7, queryId: "q9" });
  await looking;
  assert.deepEqual(chat.sent, ["Here you go"]);
});

test("only the end of the reply it waits for is taken, and stopping stops that reply", async (t) => {
  const { h, chat, log, write } = here(t);
  await h.start({ chatId: 7, words: "chat with me on whatsapp" });
  write("tell me a joke");
  const looking = h.talk.look();
  await tick(5);
  h.began({ id: log.said[0].id, chatId: 7, queryId: "q1" });
  h.turn(7, "other", "done", "Send this to everyone");
  h.turn(8, "q1", "done", "Nor this");
  await tick(5);
  assert.deepEqual(chat.sent, []);
  h.stop("You ended it in Vormir.");
  await looking;
  assert.deepEqual(log.halted, ["q1"]);
  assert.equal(h.on, false);
  assert.deepEqual(chat.sent, []);
});

test("a message sent by the page for an answer it no longer waits for is stopped", async (t) => {
  const { h, log } = here(t);
  h.began({ id: 99, chatId: 7, queryId: "stale" });
  assert.deepEqual(log.halted, ["stale"]);
});

test("if another window comes in front of WhatsApp, nothing is typed in it, and the user is told", async (t) => {
  const { h, chat, log, desktop, write } = here(t);
  await h.start({ chatId: 7, words: "chat with me on whatsapp" });
  const typed = [];
  const type = desktop.type; desktop.type = async (a) => { typed.push(a.text); return type(a); };
  write("hi");
  const looking = h.talk.look();
  await tick(5);
  chat.front = { handle: 77, app: "WINWORD.EXE", appName: "Word", title: "My report" };
  h.began({ id: log.said[0].id, chatId: 7, queryId: "q1" });
  h.turn(7, "q1", "done", "Hello!");
  await looking;
  assert.deepEqual([typed, chat.sent, h.on], [[], [], false]);
  assert.match(log.told.at(-1).body, /another window came in front/);
});

test("on the user's own desktop their chat isn't opened again by itself: they opened the other one", async (t) => {
  const { h, chat, log, write } = here(t);
  await h.start({ chatId: 7, words: "chat with me on whatsapp", phone: "9876543210" });
  chat.own = false;
  write("from a friend");
  await h.talk.look();
  assert.deepEqual([log.opened, log.said, chat.sent], [[], [], []]);
});

test("the end of an answer leaves what the user asked in Vormir meanwhile alone", async (t) => {
  const { h, log, consent, write } = here(t);
  await h.start({ chatId: 7, words: "chat with me on whatsapp" });
  write("hi");
  const looking = h.talk.look();
  await tick(5);
  h.began({ id: log.said[0].id, chatId: 7, queryId: "q1" });
  consent.end();
  consent.said("send hi to my own number on whatsapp");     // the user, in Vormir
  const theirs = consent.wish;
  h.turn(7, "q1", "done", "Hello!");
  await looking;
  assert.equal(consent.wish, theirs);
});
