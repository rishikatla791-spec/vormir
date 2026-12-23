/* A conversation on WhatsApp on the user's own desktop, begun by Vormir: in the user's chat with themselves, where they
   write from their phone; or with one person they named in Vormir by number, when their lock "only me" is off. It goes on
   until stop or bye is written there, they stop it in Vormir, or switch Desktop off.

   WhatsApp runs once on a PC. Once it is open on the user's desktop, Vormir's own Windows can't open it as well, so the
   conversation is held where WhatsApp is. The loop is desk-whatsapp.js and the window desk-whatsapp-window.js, the same
   as in Vormir's own Windows; what differs is where an answer comes from: the chat in Vormir where the user asked for
   the conversation. Its page sends each message there (static/vormir-desktops.js), and the server says when the answer
   is done (vormir/turn, app.py). */
"use strict";

const { WhatsAppTalk, NOT_OWN, wantsTalk, nameOf, bare, wordsOf, sameName, namedIn, fullName, sameFull } = require("./desk-whatsapp");
const { WhatsAppWindow } = require("./desk-whatsapp-window");
const { chooseWhatsApp } = require("./desk-whatsapp-web");
const { asHelios } = require("./desk-consent");
const { asksRead } = require("./desk-whatsapp-read");
const { digits, withCountry, numbersIn, openNumber } = require("./desk-whatsapp-numbers");

const BEGIN_MS = 60000;                  // how long the page may take to send a message
const THINK_MS = 15 * 60000;             // an answer that takes longer is given up
const KEPT_ENDS = 20;                    // answers whose end came before the page said it sent them
const OFF = "Desktop was switched off.";
const STARTED = "Chatting with you on WhatsApp. Write stop there to end it.";
const LOCKED = "The user's lock \"only me\" is on, so Vormir chats on WhatsApp only with them, in their own chat. Tell them that, and that if they write \"you can send messages to others\" in Vormir, it switches off and this conversation begins by itself, without them asking again.";
const UNNAMED = "The number has to be one the user wrote in Vormir. Leave contact_phone out to find the person by name.";
const NO_NAME = "Give contact_name: the name the user called this person, as they wrote it. Vormir finds them by it in WhatsApp, or checks it against the name WhatsApp shows for the number.";
const NOT_SAID = (name) => `The user's own words don't name ${name}. Give contact_name exactly as they wrote it.`;
// Something only the user can answer: held for their answer (desk-consent.js holdTalk), so it isn't asked twice.
const asking = (why) => Object.assign(new Error(why), { ask: true });
const NOT_ASKED = "The user's own words in Vormir didn't ask for a conversation on WhatsApp. Ask them in one short question whether they want one; a yes is enough.";
const RELOCKED = "The lock \"only me\" was switched on, so the chat has ended.";
// Writing as the user, to one person: only when their own words in Vormir ask for it, about that person, and never against
// them. An ask is a verb of chatting near "as me", "like me", "naa laaga"... in one clause that names the person (or
// him, her, tho, ki); or "don't tell him it's an AI". Any refusal near such words anywhere ("without pretending to be
// me", "naa laaga matladaku") and it is no.
const AS_VERB = /\b(?:chat|chatting|talk|talking|reply|replying|text|texting|message|messaging|answer|answering|write|writing|respond|responding|convo|conversation|matladu|maatladu|matladandi|cheyyi|chey|pampu)\b/g;
const AS_PHRASE = /\bas me\b|\blike me\b(?!\s+to\b)|\bin my (?:name|style|voice|way)\b|\bpretend(?:ing)?\s+(?:to be|(?:that )?you'?re|(?:that )?you are)\s+me\b|\bas if (?:you'?re|you are) me\b|\bnaa?\s*laa?ga\b|\bnaala\b|\bnen[eu]\s+ani\b/;
const AS_HIDE = /\b(?:don'?t|do not|never)\s+(?:tell|let)\s+[\p{L}\p{N}]+\s+(?:know\s+)?(?:that\s+)?(?:you'?re|you are|it'?s|it is|this is)\s+(?:an?\s+)?(?:ai|bot|robot|vormir)\b/gu;
const AS_ANY = /\bas me\b|\blike me\b|\bin my\b|\bpretend|\bpos(?:e|ing)\b|\bact(?:ing)? as\b|\bimpersonat|\bbe me\b|\bnaa?\s*laa?ga\b|\bnaala\b|\bnen[eu]\s+ani\b/;
const AS_NO = /\b(?:don'?t|do not|dont|never|not|without|avoid|stop|can'?t|cannot|shouldn'?t|won'?t|wouldn'?t|no need|vaddu|vadhu)\b|\b[\p{L}]+aku\b/u;
const PERSON = /\b(?:him|her|them|tho|ki|thanu|aame|atanu|athanu)\b/;
const wordAt = (text, at) => text.slice(0, at).split(/\s+/).filter(Boolean).length;
function asksAsMe(words, name = "") {
  const t = String(words || "").toLowerCase().replace(/[\u2018\u2019]/g, "'");
  const sentences = t.split(/[.!?;\n]+/);
  // A refusal anywhere near such words: no, whatever else was said.
  if (sentences.some((x) => { const left = x.replace(AS_HIDE, " "); return AS_ANY.test(left) && AS_NO.test(left); })) return false;
  return sentences.flatMap((x) => x.split(/,|\s-\s|\bbut\b/)).some((clause) => {
    if (!(PERSON.test(clause) || (name && namedIn(clause, name)))) return false;
    if (new RegExp(AS_HIDE.source, "u").test(clause)) return true;
    const phrase = AS_PHRASE.exec(clause);
    if (!phrase) return false;
    const at = wordAt(clause, phrase.index);
    return [...clause.matchAll(AS_VERB)].some((v) => Math.abs(wordAt(clause, v.index) - at) <= 6);
  });
}
const NOT_ASKED_AS_ME = "The user's own words didn't ask you to write as them. Vormir chats as itself, an AI, unless they ask in Vormir for it to write as them with this person. Leave as_me out, or ask them.";
const AS_ME_ALONE = "Writing as the user is only with another person they named; in their own chat Vormir is itself.";
const AS_ME_OWNER = "Give owner_name: the user's own first name. Writing as them, Vormir needs it to say honestly whose assistant it is, if the other person asks whether it is an AI.";

class TalkHere {
  /** desktop: the user's Desktop connector; helper: its native helper; quick: opens a chat by number; consent: what the
      user's words allow (desk-consent.js). say(message): has the page send it; halt(queryId): has it stopped;
      notify({ title, body, chatId }). */
  constructor({ desktop, helper, quick, consent, say, halt, notify, web = null, now = () => Date.now(), beginMs = BEGIN_MS, thinkMs = THINK_MS }) {
    Object.assign(this, { desktop, consent, say, halt, notify, now, beginMs, thinkMs, chatId: null, contact: null, next: 1, pending: null, early: new Map() });
    // web: WhatsApp in Vormir's own browser (desk-whatsapp-web.js), used when it is signed in there; else the desktop's.
    this.wa = this.home = new WhatsAppWindow({ helper, desktop, quick, where: "on your desktop", now: () => this.now() });
    this.web = web;
    this.talk = new WhatsAppTalk({ read: ({ peek = false } = {}) => this.wa.chat({ reopen: !peek }), send: (text) => this.wa.write(text),
      think: (text, more) => this._think(text, more), cut: () => this._cut("You ended it on WhatsApp."), free: () => this._free(),
      ended: (why) => this._ended(why), now: () => this.now() });
  }
  get on() { return this.talk.on; }
  /** Is it writing an answer to another person now? Then Helios's tools refuse everything (connectors.js). */
  answeringOther() { return !!(this.pending && this.contact); }
  state() { const s = this.talk.state(); return s && { ...s, chatId: this.chatId }; }

  /** Begin. words: what the user wrote in Vormir; chatId: the chat they wrote it in, which holds the conversation.
      phone: their own number, to open their chat when another one is open. contact: { phone, name } of the person they
      named, for a conversation with them instead; owner: the user's name, said in Vormir's first message to them.
      first: what Vormir asks in its first message. asMe: it writes as the user, which only their own words allow. */
  async start({ chatId, words, overheard = false, phone = "", answerLast = false, contact = null, owner = "", first = "", waitFirst = false, asMe = false, confirmed = false }) {
    const said = String(words || "");
    if (asMe === true) {
      if (!contact) throw asking(AS_ME_ALONE);
      if (overheard || !asksAsMe(said, contact.name)) throw asking(NOT_ASKED_AS_ME);
      if (!nameOf(owner)) throw asking(AS_ME_OWNER);
    }
    if (overheard || !wantsTalk(said, contact ? contact.name : "", { confirmed: confirmed === true })) throw asking(NOT_ASKED);
    // Reading is the safe one: a request that reads a chat ("summarise today's chat") never starts a conversation.
    if (this.consent.readOnly || asksRead(said)) throw new Error("This request asked to read WhatsApp, so no conversation is started from it. Give the user what was read; they can ask for a conversation in a new message.");
    if (!Number.isInteger(chatId) || chatId <= 0) throw new Error("Vormir doesn't know which of its chats asked for this. Ask the user to ask again in Vormir.");
    // In Vormir's own browser it needs nothing of the user's desktop, so Desktop may be off; on the desktop it may not.
    const wa = await chooseWhatsApp(said, this.web, this.home);
    if (wa === this.home && !this.desktop.enabled) throw new Error("Desktop is switched off. Ask the user to switch it on in Vormir's title bar, or to sign in to WhatsApp in Vormir's browser.");
    this.stop("A new conversation began.");
    this.wa = wa;
    const inBrowser = this.wa === this.web ? " in Vormir's browser" : "";
    const them = contact ? await this._openContact(said, contact) : null;
    if (contact && !them) throw asking(UNNAMED);
    // Finding them takes a while: the lock may have been switched on meanwhile.
    if (them && this.consent.onlyMe()) throw Object.assign(new Error(LOCKED), { locked: true });
    if (!them) await this._openOwn(phone);
    this.chatId = chatId;
    this.contact = them && { ...them, asMe: asMe === true, owner: nameOf(owner) };
    // Their own chat isn't opened again by itself here: on their desktop another one is open because they opened it.
    // It goes on long after this call of Helios is over, and what it sends is the user's wish, not Helios's.
    const state = await asHelios.run(false, () => this.talk.start({ answerLast: answerLast === true, first, waitFirst: waitFirst === true, contact: them && { name: them.name, full: them.full, owner, asMe: asMe === true } }));
    this.desktop.say(!them ? STARTED : asMe === true ? `Chatting with ${them.name} on WhatsApp${inBrowser} as you. Write in that chat yourself, or stop it in Vormir, to take over.`
      : `Chatting with ${them.name} on WhatsApp${inBrowser}. They end it by writing bye vormir.`);
    return state;
  }
  async _openOwn(phone) {
    this.wa.right = (c) => !!c.own;
    this.wa.wrong = "your own chat isn't the one that is open.";
    let chat = await this.wa.chat({ reopen: false }).catch(() => ({ open: false }));
    const home = withCountry(phone);
    if (!chat.own && home) { await this.wa.quick.whatsapp({ phone: home }); chat = await this.wa.chat({ reopen: false }); }
    if (!chat.open) throw new Error("No WhatsApp chat is open. Open the user's own chat (WhatsApp calls it Message yourself), then try again; or give phone, the user's own number with its country code.");
    if (!chat.own) throw new Error(NOT_OWN);
  }
  /** The chat with the person the user named: by their name, found with WhatsApp's own search, or by their number. Both
      have to be in the user's own words, and the lock "only me" off. The name WhatsApp shows is then whom every Send is
      checked against. */
  async _openContact(said, contact) {
    const asked = nameOf(contact.name), number = digits(contact.phone) ? withCountry(contact.phone) : "";
    if (number && !numbersIn(said).includes(number)) return null;
    if (!wordsOf(asked).length) throw asking(NO_NAME);
    if (!number && !namedIn(said, asked)) throw asking(NOT_SAID(asked));
    if (this.consent.onlyMe()) throw Object.assign(new Error(LOCKED), { locked: true });
    const { name, full } = number ? await this._byNumber(number, asked) : await this.wa.find(asked, said);
    // Every Send: the whole name, emoji and all, so that two chats saved alike but for an emoji are told apart.
    this.wa.right = (c) => !c.own && sameFull(c.to, full);
    this.wa.wrong = `the chat with ${name} isn't the one that is open.`;
    return { name, full, phone: number };
  }
  _byNumber(number, asked) { return openNumber(this.wa, number, asked); }
  stop(why = "") { this.talk.stop(why); this._cut(why || "You stopped it."); }

  /* --- an answer, from the chat in Vormir ---------------------------------------- */
  _think(text, { pictures = [], style = [] } = {}) {
    return new Promise((resolve, reject) => {
      const p = this.pending = { id: this.next++, chatId: this.chatId, queryId: null, resolve, reject, timers: [] };
      const later = (ms, why) => { const t = setTimeout(() => { if (this.pending === p) this._cut(why); }, ms); if (t.unref) t.unref(); p.timers.push(t); };
      // In the user's own chat it may ask Helios for things, but only what is written in Vormir allows sending to others or
      // deleting. Another person's words allow nothing.
      this.consent.end();
      if (!this.contact) this.consent.said(text, { overheard: "whatsapp" });
      this.wa.shots(pictures).then(({ images, unseen }) => {
        if (this.pending !== p) return;                     // stopped while it looked
        later(this.beginMs, "Vormir's page didn't answer");
        later(this.thinkMs, "it took too long");
        this.say({ id: p.id, chatId: p.chatId, text, ...(this.contact ? { from: this.contact.name } : {}), ...(this.contact && this.contact.asMe ? { asMe: true, owner: this.contact.owner, style } : {}), ...(pictures.length ? { pictures: images, unseen } : {}) });
      });
    });
  }
  /** The page sent it: queryId is the reply's. */
  began({ id, chatId, queryId }) {
    const p = this.pending;
    if (!p || p.id !== id || p.chatId !== chatId) { if (queryId) this.halt(queryId); return; }
    p.queryId = String(queryId || "");
    clearTimeout(p.timers.shift());                          // the page answered
    const end = this.early.get(p.queryId);
    if (end) { this.early.delete(p.queryId); this.turn(chatId, p.queryId, end.phase, end.text); }
  }
  /** The page couldn't send it. */
  refused(id, why) { if (this.pending && this.pending.id === id) this._settle(false, why); }
  /** The server: the reply queryId in chatId began or ended ("done" with its text, "failed", "idle"). */
  turn(chatId, queryId, phase, text = "") {
    const p = this.pending;
    if (phase === "thinking" || !p || p.chatId !== chatId) return;
    if (p.queryId === null) {                                // it ended before the page said it was sent
      this.early.set(String(queryId), { phase, text });
      if (this.early.size > KEPT_ENDS) this.early.delete(this.early.keys().next().value);
      return;
    }
    if (p.queryId !== String(queryId)) return;
    this._settle(phase === "done", text || (phase === "idle" ? "it was stopped" : "Helios couldn't answer"));
  }
  _settle(ok, text) {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    p.timers.forEach(clearTimeout);
    // Only its own: what the user asked in Vormir meanwhile stays theirs.
    if (this.consent.wish && this.consent.wish.overheard === "whatsapp") this.consent.end();
    if (ok) p.resolve(text); else p.reject(new Error(text));
  }
  _cut(why) {
    const p = this.pending;
    if (!p) return;
    if (p.queryId) this.halt(p.queryId);
    this._settle(false, why);
  }

  /** May it look and write now: not while Helios works on something else here, nor while the user has stopped it. */
  _free() {
    if (this.contact && this.talk.on && this.consent.onlyMe()) { this.stop(RELOCKED); return false; }
    // In Vormir's browser nothing of the user's desktop is used: only Helios being busy here holds it.
    if (this.wa === this.web) return !this.pending;
    if (!this.desktop.enabled) { this.stop(OFF); return false; }
    return !this.pending && !this.desktop.paused && !this.desktop.halted && !this.desktop.thinking;
  }
  _ended(why) {
    if (!why) return;
    this.notify({ title: "The WhatsApp chat has ended", body: why, chatId: this.chatId });
    this.desktop.say(`The WhatsApp chat has ended: ${why}`);
  }
}

module.exports = { TalkHere, asksAsMe };
