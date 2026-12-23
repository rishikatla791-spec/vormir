"use strict";
// One WhatsApp message to someone the user named (desk-whatsapp-send.js), with a pretended WhatsApp: what is sent where.
const test = require("node:test");
const assert = require("node:assert/strict");
const { WhatsAppSender, ownWords, addressed } = require("../desk-whatsapp-send");
const { Consent } = require("../desk-consent");

function sender(t, { lock = false, talking = false, found = "Vishnu Kumar", shows = found, fail = 0, pressed = false } = {}) {
  const log = { found: [], opened: [], written: [], rights: [] };
  let failing = fail;
  const wa = {
    right: () => false,
    find: async (asked, said) => { log.found.push([asked, said]); return { name: found, full: found }; },
    quick: { whatsapp: async ({ phone }) => { log.opened.push(phone); return { ready: true }; } },
    chat: async () => ({ open: true, own: false, to: `Type a message to ${shows}` }),
    write: async (text) => {
      log.rights.push([wa.right({ own: false, to: `Type a message to ${shows}` }), wa.right({ own: false, to: "Type a message to Priya" })]);
      if (log.beforeSend) await log.beforeSend();
      // As the real one does: the chat is checked right before Send.
      if (!wa.right({ own: false, to: `Type a message to ${shows}` })) throw Object.assign(new Error(wa.wrong), { unsent: true });
      if (failing > 0) { failing -= 1; log.tries = (log.tries || 0) + 1; throw Object.assign(new Error(pressed ? "Send was pressed, but the words are still in the box." : "the message box didn't take the words."), { unsent: !pressed }); }
      log.written.push(text);
    },
  };
  const consent = new Consent({ onlyMe: () => log.lock ?? lock });
  const s = new WhatsAppSender({ wa, consent, talking: () => talking });
  const ask = (words, args = {}) => { consent.end(); consent.said(words); return s.send({ words, contact: { name: "Vishnu" }, owner: "Rishi", ...args }); };
  return { s, log, consent, ask };
}

test("the user's own words go as they are, to the one person found by name, once", async (t) => {
  const { log, ask } = sender(t);
  const r = await ask("send vishnu a whatsapp message: I'll be late, start without me", { text: "I'll be late, start without me" });
  assert.deepEqual(log.written, ["I'll be late, start without me"]);
  assert.deepEqual(log.found, [["Vishnu", "send vishnu a whatsapp message: I'll be late, start without me"]]);
  assert.deepEqual(log.rights, [[true, false]], "the chat with Vishnu Kumar, and no other, may be written in");
  assert.deepEqual([r.name, r.own], ["Vishnu Kumar", true]);
});

test("one message goes by the WhatsApp chosen for it (Vormir's browser when signed in there), with the same checks", async (t) => {
  const { s: desk, log, ask } = sender(t);
  const web = { ...desk.wa, used: [], find: async (asked) => { web.used.push(asked); return { name: "Vishnu Kumar", full: "Vishnu Kumar" }; },
    chat: async () => ({ open: true, own: false, to: "Vishnu Kumar" }),
    write: async (text) => { if (!web.right({ own: false, to: "Vishnu Kumar" }) || web.right({ own: false, to: "Priya" })) throw new Error("not checked"); web.used.push(text); } };
  desk.choose = async (words) => (/desktop/.test(words) ? desk.home : web);
  await ask("send vishnu a whatsapp message: on my way", { text: "on my way" });
  assert.deepEqual([web.used, log.written, log.found], [["Vishnu", "on my way"], [], []]);
  // Locked meanwhile: nothing is chosen or sent.
  log.lock = true;
  await assert.rejects(ask("send vishnu a whatsapp message: hi", { text: "hi" }), (err) => err.locked === true);
  assert.equal(web.used.length, 2);
});

test("words of Helios's own go signed as Vormir's, never as the user's", async (t) => {
  const { log, ask } = sender(t);
  await ask("tell vishnu on whatsapp that i will be late", { text: "Hi Vishnu, Rishi will be about 20 minutes late." });
  assert.deepEqual(log.written, ["Hi Vishnu, Rishi will be about 20 minutes late. (Sent by Vormir, Rishi's AI assistant.)"]);
});

test("in Telugu, in its own letters or in English ones, the user's words go as they are", async (t) => {
  for (const [words, text] of [["vishnu ki whatsapp lo message pampu: nenu late ga vastha", "nenu late ga vastha"], ["Vishnu కి WhatsApp లో పంపు: నేను లేట్ గా వస్తా", "నేను లేట్ గా వస్తా"]]) {
    const { log, ask } = sender(t);
    await ask(words, { text });
    assert.deepEqual(log.written, [text], words);
  }
});

test("only once a request, and tried again only when it surely didn't go", async (t) => {
  const one = sender(t, { fail: 1 });
  await one.ask("send vishnu a whatsapp message: on my way", { text: "on my way" });
  assert.deepEqual(one.log.written, ["on my way"]);
  await assert.rejects(one.s.send({ words: "send vishnu a whatsapp message: on my way", contact: { name: "Vishnu" }, text: "on my way" }), /already tried one message/);
  const two = sender(t, { fail: 2 });
  await assert.rejects(two.ask("send vishnu a whatsapp message: on my way", { text: "on my way" }), /box didn't take the words/);
  assert.deepEqual(two.log.written, []);
  // It surely didn't go, so it may be tried again in that request.
  await two.s.send({ words: "send vishnu a whatsapp message: on my way", contact: { name: "Vishnu" }, text: "on my way" });
  assert.deepEqual(two.log.written, ["on my way"]);
  // Once Send was pressed it may have gone: never again, and the user is told.
  const went = sender(t, { fail: 1, pressed: true });
  await assert.rejects(went.ask("send vishnu a whatsapp message: on my way", { text: "on my way" }), (err) => /Send was pressed/.test(err.message) && err.maybeSent === true);
  assert.equal(went.log.tries, 1);
});

test("nothing is sent unless the user's own words ask, for someone they named, with the lock off and nothing else going on", async (t) => {
  const x = sender(t);
  await assert.rejects(x.ask("open vishnu's whatsapp", { text: "hi" }), /didn't ask to send a WhatsApp message/);
  await assert.rejects(x.ask("send my friend a whatsapp message: hi", { text: "hi" }), /don't name Vishnu/);
  await assert.rejects(x.ask("send vishnu a whatsapp message: hi", { text: "hi", contact: { name: "Vishnu", phone: "91234 56789" } }), /number has to be one the user wrote/);
  await assert.rejects(x.ask("send vishnu a whatsapp message: hi", { text: "  " }), /Give text/);
  x.consent.end(); x.consent.said("read vishnu's whatsapp and send hi"); x.consent.readOnly = true;
  await assert.rejects(x.s.send({ words: "read vishnu's whatsapp and send hi", contact: { name: "Vishnu" }, text: "hi" }), /asked to read WhatsApp/);
  const locked = sender(t, { lock: true });
  const err = await locked.ask("send vishnu a whatsapp message: hi", { text: "hi" }).catch((e) => e);
  assert.equal(err.locked, true);
  const busy = sender(t, { talking: true });
  await assert.rejects(busy.ask("send vishnu a whatsapp message: hi", { text: "hi" }), /conversation is being held/);
  assert.deepEqual([x.log.found, locked.log.found, busy.log.found, x.log.written, locked.log.written, busy.log.written], [[], [], [], [], [], []]);
});

test("by a number the user wrote, only when WhatsApp shows the name they gave", async (t) => {
  const ok = sender(t, { shows: "Vishnu Kumar" });
  await ok.ask("send vishnu 98765 43210 a whatsapp message: hi", { text: "hi", contact: { name: "Vishnu", phone: "98765 43210" } });
  assert.deepEqual([ok.log.opened, ok.log.found, ok.log.written], [["919876543210"], [], ["hi"]]);
  const other = sender(t, { shows: "Priya" });
  await assert.rejects(other.ask("send vishnu 98765 43210 a whatsapp message: hi", { text: "hi", contact: { name: "Vishnu", phone: "98765 43210" } }), /shows \+919876543210 as Priya, not Vishnu\. Nothing was sent/);
  assert.deepEqual(other.log.written, []);
});

test("never two lines (Enter would send half), never from a request that reads, never when told not to", async (t) => {
  const x = sender(t);
  await x.ask("send vishnu a whatsapp message: on my way\nsee you soon", { text: "on my way\nsee you soon" });
  assert.deepEqual(x.log.written, ["on my way see you soon"]);
  for (const words of ["tell me what vishnu said on whatsapp today", "summarise my whatsapp chat with vishnu and tell him ok", "don't send vishnu anything on whatsapp", "vishnu ki whatsapp lo emi pampaku"]) {
    const y = sender(t);
    await assert.rejects(y.ask(words, { text: "ok" }), /asked to read WhatsApp|didn't ask to send/, words);
    assert.deepEqual(y.log.written, [], words);
  }
});

test("ownWords: every word of the message is one the user wrote", () => {
  assert.equal(ownWords("tell vishnu: I'll be LATE!", "i'll be late"), true);
  assert.equal(ownWords("tell vishnu i'll be late", "Hi, I'll be late"), false);
  assert.equal(ownWords("anything", ""), false);
});

test("one at a time: two sends at once can't share the window", async (t) => {
  const x = sender(t);
  let go; x.log.beforeSend = () => new Promise((r) => { go = r; });
  x.consent.end(); x.consent.said("send vishnu a whatsapp message: hi");
  const one = x.s.send({ words: "send vishnu a whatsapp message: hi", contact: { name: "Vishnu" }, text: "hi" });
  await assert.rejects(x.s.send({ words: "send vishnu a whatsapp message: hi", contact: { name: "Priya" }, text: "secret" }), /One at a time/);
  await new Promise((r) => setImmediate(r)); go(); await one;
  assert.deepEqual(x.log.written, ["hi"]);
});

test("right before Send: the lock switched on, or the user writing again, stops it", async (t) => {
  const locked = sender(t);
  locked.log.beforeSend = async () => { locked.log.lock = true; };
  await assert.rejects(locked.ask("send vishnu a whatsapp message: hi", { text: "hi" }), /lock "only me" was switched on/);
  const again = sender(t);
  again.log.beforeSend = async () => { again.consent.said("wait, don't send it"); };
  await assert.rejects(again.ask("send vishnu a whatsapp message: hi", { text: "hi" }), /wrote again meanwhile/);
  assert.deepEqual([locked.log.written, again.log.written], [[], []]);
});

test("whom it goes to: the person the words address, not a name inside the message", async (t) => {
  const x = sender(t);
  await assert.rejects(x.ask("tell vishnu on whatsapp that priya is annoying", { text: "priya is annoying", contact: { name: "Priya" } }), /isn't whom the message is for/);
  await assert.rejects(x.ask("send vishnu a whatsapp message: priya says hi", { text: "hi", contact: { name: "Priya" } }), /isn't whom the message is for/);
  assert.deepEqual(x.log.found, []);
  for (const words of ["send vishnu a whatsapp message: hi", "send a whatsapp message to vishnu: hi", "tell vishnu on whatsapp i reached", "whatsapp vishnu: hi", "vishnu ki whatsapp lo hi ani pampu", "Vishnu కి WhatsApp లో hi పంపు", "wish vishnu happy birthday on whatsapp", "let vishnu know on whatsapp that i reached"]) assert.equal(addressed(words, "Vishnu"), true, words);
});

test("only the user's own words, exactly as they wrote them, go unsigned", () => {
  assert.equal(ownWords("send vishnu a whatsapp message that i am not coming", "i am coming"), false);
  assert.equal(ownWords("send vishnu a whatsapp message: ok", "ok \u{1F595}"), false);
  assert.equal(ownWords("send vishnu a whatsapp message: I'll be LATE, start without me", "i'll be late, start without me"), true);
  assert.equal(ownWords("Vishnu కి WhatsApp లో నేను లేట్ గా వస్తా అని పంపు", "నేను లేట్ గా వస్తా"), true);
});

test("questions, \"don't\" in any quote, and other things are never a request to send", async (t) => {
  for (const words of ["don\u2019t send vishnu a whatsapp message", "did vishnu message me on whatsapp", "did vishnu reply on whatsapp", "check if vishnu sent a message on whatsapp", "how do i send vishnu a whatsapp message",
    "send nothing to vishnu on whatsapp", "i won't tell vishnu on whatsapp", "delete vishnu's whatsapp message", "tell me vishnu's whatsapp number", "forward vishnu's whatsapp message to amma"]) {
    const x = sender(t);
    await assert.rejects(x.ask(words, { text: "ok" }), /didn't ask to send/, words);
  }
  const polite = sender(t);
  await polite.ask("can you send vishnu a whatsapp message: hi?", { text: "hi?" });
  assert.deepEqual(polite.log.written, ["hi?"]);
});

test("a tab or a new line is never typed, and a long message is refused rather than cut", async (t) => {
  const x = sender(t);
  await x.ask("send vishnu a whatsapp message: a\tb\u2028c", { text: "a\tb\u2028c" });
  assert.deepEqual(x.log.written, ["a b c"]);
  const y = sender(t);
  await assert.rejects(y.ask("send vishnu a whatsapp message: long", { text: "x".repeat(1001) }), /longer than 1000/);
});

test("a time in the user's words is for later: nothing is sent now", async (t) => {
  const x = sender(t);
  await assert.rejects(x.ask("send vishnu a whatsapp message at 9:30 pm: happy birthday", { text: "happy birthday" }), /whatsapp_later/);
  assert.deepEqual([x.log.found, x.log.written], [[], []]);
  await x.ask("tell vishnu on whatsapp I'll come at 9 pm", { text: "I'll come at 9 pm" });
  assert.deepEqual(x.log.written, ["I'll come at 9 pm"], "a time only inside the message is part of it");
});

test("one message a request, now or for later; a message set for later never uses up the request going on", async (t) => {
  const x = sender(t);
  x.s.alsoUsed = () => x.consent.request;
  await assert.rejects(x.ask("send vishnu a whatsapp message: hi", { text: "hi" }), /already set a message for later/);
  x.s.alsoUsed = () => null;
  x.consent.end(); x.consent.said("send vishnu a whatsapp message: hi");
  const stored = { onlyMe: () => false, readOnly: false, request: "later:1", text: "send vishnu a whatsapp message at 9 pm: happy birthday" };
  await x.s.send({ words: "send vishnu a whatsapp message: hi", contact: { name: "Vishnu" }, text: "hi" });
  // One set for later goes out while that request is still being answered: the request has still used its one.
  await x.s.send({ words: stored.text, contact: { name: "Vishnu" }, text: "happy birthday", consent: stored });
  await assert.rejects(x.s.send({ words: "send vishnu a whatsapp message: hi", contact: { name: "Vishnu" }, text: "hi" }), /already tried one message/);
  assert.deepEqual(x.log.written, ["hi", "happy birthday"]);
});
