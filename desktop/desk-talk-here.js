/* A conversation on WhatsApp on the user's own desktop: they write from their phone, in their chat with themselves, and
   Vormir answers there, until they write stop, stop it in Vormir, or switch Desktop off.

   WhatsApp runs once on a PC. Once it is open on the user's desktop, Vormir's own Windows can't open it as well, so the
   conversation is held where WhatsApp is. The loop is desk-whatsapp.js and the window desk-whatsapp-window.js, the same
   as in Vormir's own Windows; what differs is where an answer comes from: the chat in Vormir where the user asked for
   the conversation. Its page sends each message there (static/vormir-desktops.js), and the server says when the answer
   is done (vormir/turn, app.py). */
"use strict";

const { WhatsAppTalk, NOT_OWN, wantsTalk } = require("./desk-whatsapp");
const { WhatsAppWindow } = require("./desk-whatsapp-window");
const { asHelios } = require("./desk-consent");

const BEGIN_MS = 60000;                  // how long the page may take to send a message
const THINK_MS = 15 * 60000;             // an answer that takes longer is given up
const KEPT_ENDS = 20;                    // answers whose end came before the page said it sent them
const OFF = "Desktop was switched off.";
const STARTED = "Chatting with you on WhatsApp. Write stop there to end it.";

const digits = (s) => String(s || "").replace(/\D/g, "");

class TalkHere {
  /** desktop: the user's Desktop connector; helper: its native helper; quick: opens a chat by number; consent: what the
      user's words allow (desk-consent.js). say(message): has the page send it; halt(queryId): has it stopped;
      notify({ title, body, chatId }). */
  constructor({ desktop, helper, quick, consent, say, halt, notify, now = () => Date.now(), beginMs = BEGIN_MS, thinkMs = THINK_MS }) {
    Object.assign(this, { desktop, consent, say, halt, notify, now, beginMs, thinkMs, chatId: null, next: 1, pending: null, early: new Map() });
    this.wa = new WhatsAppWindow({ helper, desktop, quick, where: "on your desktop", now: () => this.now() });
    this.talk = new WhatsAppTalk({ read: ({ peek = false } = {}) => this.wa.chat({ reopen: !peek }), send: (text) => this.wa.write(text),
      think: (text, more) => this._think(text, more), cut: () => this._cut("You ended it on WhatsApp."), free: () => this._free(),
      ended: (why) => this._ended(why), now: () => this.now() });
  }
  get on() { return this.talk.on; }
  state() { const s = this.talk.state(); return s && { ...s, chatId: this.chatId }; }

  /** Begin, in the user's own chat. words: what they wrote in Vormir; chatId: the chat they wrote it in, which holds the
      conversation. phone: their own number, to open their chat when another one is open. */
  async start({ chatId, words, overheard = false, phone = "", answerLast = false }) {
    if (overheard || !wantsTalk(String(words || ""))) throw new Error("The user's own words in Vormir didn't ask for a conversation on WhatsApp. Ask them whether they want one.");
    if (!this.desktop.enabled) throw new Error("Desktop is switched off. Ask the user to switch it on in Vormir's title bar.");
    if (!Number.isInteger(chatId) || chatId <= 0) throw new Error("Vormir doesn't know which of its chats asked for this. Ask the user to ask again in Vormir.");
    const number = digits(phone), home = number.length === 10 ? `91${number}` : number;
    let chat = await this.wa.chat({ reopen: false }).catch(() => ({ open: false }));
    if (!chat.own && home) { await this.wa.quick.whatsapp({ phone: home }); chat = await this.wa.chat({ reopen: false }); }
    if (!chat.open) throw new Error("No WhatsApp chat is open. Open the user's own chat (WhatsApp calls it Message yourself), then try again; or give phone, the user's own number with its country code.");
    if (!chat.own) throw new Error(NOT_OWN);
    this.talk.stop();
    this.chatId = chatId;
    // Their own chat isn't opened again by itself here: on their desktop another one is open because they opened it.
    // It goes on long after this call of Helios is over, and what it sends is the user's wish, not Helios's.
    const state = await asHelios.run(false, () => this.talk.start({ answerLast: answerLast === true }));
    this.desktop.say(STARTED);
    return state;
  }
  stop(why = "") { this.talk.stop(why); this._cut(why || "You stopped it."); }

  /* --- an answer, from the chat in Vormir ---------------------------------------- */
  _think(text, { pictures = [] } = {}) {
    return new Promise((resolve, reject) => {
      const p = this.pending = { id: this.next++, chatId: this.chatId, queryId: null, resolve, reject, timers: [] };
      const later = (ms, why) => { const t = setTimeout(() => { if (this.pending === p) this._cut(why); }, ms); if (t.unref) t.unref(); p.timers.push(t); };
      // It may ask Helios for things, but only what is written in Vormir allows sending to others or deleting.
      this.consent.end();
      this.consent.said(text, { overheard: "whatsapp" });
      this.wa.shots(pictures).then(({ images, unseen }) => {
        if (this.pending !== p) return;                     // stopped while it looked
        later(this.beginMs, "Vormir's page didn't answer");
        later(this.thinkMs, "it took too long");
        this.say({ id: p.id, chatId: p.chatId, text, ...(pictures.length ? { pictures: images, unseen } : {}) });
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
    if (!this.desktop.enabled) { this.stop(OFF); return false; }
    return !this.pending && !this.desktop.paused && !this.desktop.halted && !this.desktop.thinking;
  }
  _ended(why) {
    if (!why) return;
    this.notify({ title: "The WhatsApp chat has ended", body: why, chatId: this.chatId });
    this.desktop.say(`The WhatsApp chat has ended: ${why}`);
  }
}

module.exports = { TalkHere };
