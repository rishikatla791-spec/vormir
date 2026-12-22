/* A conversation on WhatsApp: the user writes from their phone, in their chat with themselves, and Vormir answers there.

     start() -- the chat is the user's own? -- watch -- a new message -- think(text) -- send(reply) -- watch ... stop()

   Only in the chat that WhatsApp itself calls "Message yourself" (desk-native.cs ChatRead), looked at again right before
   every Send: nobody else can write in it, and nobody else gets an answer. The user asked for the conversation in their
   own words in Vormir; that is the permission for these answers, and for nothing else. What is written in the chat can
   ask Helios for things, but doesn't allow it to send to others or to delete (desk-consent.js).

   Both sides write from the same account, so a message is Vormir's when it is what Vormir just sent; every other one is
   the user's. Nothing here touches a window: read, send and think are given, so all of it is tested without WhatsApp. */
"use strict";

const EVERY_MS = 1500;
const MORE_MS = 1200;                    // another line may follow: people write in pieces
const SILENT_MS = 60 * 60000;            // nobody wrote for an hour: it ends by itself
const TROUBLE = 40;                      // looks that failed in a row: at least a minute
const MANY = { answers: 15, ms: 3 * 60000 };      // more than a person writes: something answers itself
const LONGEST = 1500;
const ECHO_MS = 2 * 60000;               // by then WhatsApp shows what was sent
const LOST = 5;                          // looks at a list that has nothing of the one before
const ENDS = /^(?:ok(?:ay)?[, ]+)?(?:stop|stop (?:it|now|chatting|chat|the chat|talking|replying)|end (?:the )?(?:chat|conversation)|that'?s all|bye|bye bye|good ?bye|good ?night|exit|quit)(?:[, ]+(?:vormir|now|thanks?|thank you))*[.! ]*$/i;
const BY_PHONE = "You ended it on WhatsApp.";
const NOT_OWN = "That isn't the user's own chat. Vormir only holds a conversation by itself in the chat WhatsApp calls \"Message yourself\", never with other people.";
const GOODBYE = "Okay, I'll stop here. Ask me in Vormir when you want to chat again.";

const tidy = (s) => String(s || "").replace(/\s+/g, " ").trim();
// The user's own words have to ask for it: Vormir then answers there by itself, without asking again.
const WANTS_TALK = [/whats ?app/i, /\b(?:chat|chatting|talk|talking|convo|conversation|converse|reply|replying|respond|answer|answering|text me|message me)\b/i];
const wantsTalk = (words) => WANTS_TALK.every((r) => r.test(words)) && !/\b(?:don'?t|do not|stop|never)\b[^.]{0,30}\b(?:chat|talk|reply|answer)/i.test(words);
const key = (m) => `${m.time}|${m.media ? "+" : ""}|${tidy(m.text)}`;

/* WhatsApp doesn't show a text as it was written: *bold* loses its stars, an emoji and a link stand apart, a link gets a
   preview with words of its own, and a long text is cut. So only letters, digits and emoji are compared. */
const bare = (s) => { const t = String(s || "").normalize("NFKC").toLowerCase(); return t.replace(/[^\p{L}\p{M}\p{N}\p{Extended_Pictographic}]+/gu, "") || t.replace(/\s+/g, ""); };
// A picture is looked at; more than a few at once are too many to wait for.
const MAX_PICTURES = 3;
const ENOUGH = 12, START = 60, CHANGED = 6;
/** Is what WhatsApp shows the text that was sent? */
function shows(shown, sent, enough = ENOUGH) {
  const a = bare(shown), b = bare(sent);
  return a === b || (b.length >= enough && a.includes(b)) || (a.length >= START && b.length >= START && a.slice(0, START) === b.slice(0, START));
}

/** One line of plain text, as people write in a chat: a new line would be sent as a message of its own. */
function plain(reply) {
  const t = String(reply || "").replace(/```\w*\n?([\s\S]*?)```/g, "$1").replace(/!?\[([^\]]*)\]\((\S+?)\)/g, "$1 $2").replace(/^\s*(?:#{1,6}|>)\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "\u2022 ").replace(/(\*\*|__)(.+?)\1/g, "$2").replace(/`([^`]+)`/g, "$1").replace(/\s*\n+\s*/g, " ");
  const s = tidy(t);
  return s.length > LONGEST ? `${s.slice(0, s.lastIndexOf(" ", LONGEST - 1))}\u2026` : s;
}

/** What came after the messages known before. Old ones leave the list at its top, new ones come at its end, and one in it
    may change: a preview is added, it is edited or deleted. Null when the two lists have nothing in common: then nobody
    can say what is new. */
function newer(before, now) {
  const a = before.map(key), b = now.map(key), n = a.length, m = b.length;
  if (!n) return now;
  // The longest row of messages that is in both, and the first place in the new list where it is complete.
  const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 1; i <= n; i += 1) for (let j = 1; j <= m; j += 1) L[i][j] = a[i - 1] === b[j - 1] ? L[i - 1][j - 1] + 1 : Math.max(L[i - 1][j], L[i][j - 1]);
  const best = L[n][m];
  if (!best && n > 1) return null;
  const end = L[n].indexOf(best), known = L.findIndex((row) => row[end] === best);
  // Known ones after that place have changed: the same message, with more or less of it.
  const changed = before.slice(known);
  return now.slice(end).filter((x) => {
    const i = changed.findIndex((old) => (!old.time || old.time === x.time) && (old.media && !tidy(old.text) ? x.media : bare(old.text) && (shows(x.text, old.text, CHANGED) || shows(old.text, x.text, CHANGED))));
    if (i >= 0) changed.splice(i, 1);
    return i < 0 && !/^(?:you deleted this message|this message was deleted)/i.test(tidy(x.text));
  });
}

class WhatsAppTalk {
  /** read({ peek }) -> { open, own, to, draft, messages } of the chat that is open (peek: only look, open nothing);
      send(text): writes it there and presses Send; think(text) -> the answer; cut(): give up the answer it is thinking of;
      free(): may it look and write now; ended(why): it is over; change(): something to show. */
  constructor({ read, send, think, cut = () => {}, free = () => true, ended = () => {}, change = () => {}, now = () => Date.now(), every = EVERY_MS, more = MORE_MS }) {
    Object.assign(this, { read, send, think, cut, free, ended, change, now, every, more, run: null });
  }
  get on() { return !!this.run; }
  state() { return this.run && { to: this.run.to, answers: this.run.answers.length, total: this.run.total, thinking: this.run.thinking }; }

  /** Begin, in the chat that is open. answerLast: the user's last message there is still waiting for an answer. */
  async start({ answerLast = false } = {}) {
    this.stop();
    const chat = await this.read();
    if (!chat.open) throw new Error("No WhatsApp chat is open.");
    if (!chat.own) throw new Error(NOT_OWN);
    this.run = { to: tidy(String(chat.to).replace(/^type a message( to)?/i, "")), known: chat.messages, waiting: [], mine: [], answers: [], total: 0, since: this.now(), heardAt: this.now(), changedAt: 0, bad: 0, lost: 0, thinking: false, listening: false, byPhone: false };
    const last = chat.messages[chat.messages.length - 1];
    if (answerLast && last && last.text) { this.run.waiting = [last]; this.run.changedAt = this.now(); }
    this.change();
    this._next(this.run);
    return this.state();
  }
  stop(why = "") {
    if (!this.run) return;
    clearTimeout(this.timer);
    this.run = null;
    this.ended(why);
    this.change();
  }

  _next(run) {
    // An earlier conversation's last look may end only now: it doesn't touch this one's.
    if (this.run !== run) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.look().catch(() => {}).finally(() => this._next(run)), this.every);
    if (this.timer.unref) this.timer.unref();
  }

  /** One look: what is new is kept, and answered once nothing more comes for a moment. */
  async look() {
    const { run } = this;
    if (!run || run.thinking || !this.free()) return;
    let chat;
    try {
      chat = await this.read();
      if (!chat.open || !chat.own) throw new Error("Your own WhatsApp chat isn't open any more.");
      run.bad = 0;
    } catch (err) {
      run.bad += 1;
      if (this.run === run && run.bad >= TROUBLE) this.stop(err.message);
      return;
    }
    if (this.run !== run) return;
    this._take(run, chat.messages);
    // It took a moment to look: a task may have begun meanwhile.
    if (!this.free()) return;
    if (run.waiting.length && this.now() - run.changedAt >= this.more) { await this._answer(run); return; }
    if (!run.waiting.length && this.now() - run.heardAt > SILENT_MS) this.stop("Nobody wrote there for an hour.");
  }

  // New messages, without Vormir's own.
  _take(run, messages) {
    const fresh = messages.length ? newer(run.known, messages) : null;
    // Nothing of what was known: the chat is still loading, or scrolled. What is in it isn't new.
    if (!fresh && run.lost < LOST) { run.lost += 1; return; }
    run.lost = 0;
    run.known = messages.length ? messages : run.known;
    run.mine = run.mine.filter((x) => this.now() - x.at < ECHO_MS);
    for (const m of fresh || []) {
      const i = run.mine.findIndex((x) => shows(m.text, x.text));
      if (i >= 0) { run.mine = run.mine.filter((x, k) => k !== i); continue; }
      run.waiting = [...run.waiting, m];
      run.heardAt = run.changedAt = this.now();
    }
  }
  _wantsEnd(run) { const last = run.waiting[run.waiting.length - 1]; return !!last && ENDS.test(tidy(last.text)); }

  // While Helios works on an answer, "stop" still counts.
  _listen(run) {
    const t = setTimeout(async () => {
      const on = () => this.run === run && run.listening;
      try {
        const chat = on() && await this.read({ peek: true });
        if (on() && chat.open && chat.own) this._take(run, chat.messages);
      } catch (err) { /* the next look may work */ }
      if (!on()) return;
      if (!this._wantsEnd(run)) { this._listen(run); return; }
      run.byPhone = true;
      this.stop(BY_PHONE);
      this.cut();
    }, this.every * 2);
    if (t.unref) t.unref();
  }

  async _answer(run) {
    const asked = run.waiting, words = asked.map((m) => m.text).filter(Boolean).join("\n"), bye = this._wantsEnd(run);
    const pictures = asked.filter((m) => m.media).slice(-MAX_PICTURES);
    run.waiting = [];
    if (bye) { await this._say(run, GOODBYE); if (this.run === run) this.stop(BY_PHONE); return; }
    if (!words && !pictures.length) return;
    run.answers = run.answers.filter((t) => this.now() - t < MANY.ms);
    if (run.answers.length >= MANY.answers) { this.stop("There were too many messages at once, so it stopped, in case something was answering itself."); return; }
    run.thinking = run.listening = true;
    this.change();
    this._listen(run);
    let reply = "";
    try { reply = plain(await this.think(words, { pictures })); } catch (err) { reply = `Sorry, I couldn't answer that (${tidy(err.message).slice(0, 120)}).`; }
    run.listening = false;
    if (run.byPhone) await this.send(GOODBYE).catch(() => {});
    if (this.run === run) await this._say(run, reply || "Sorry, I have no answer to that.");
    run.thinking = false;
    this.change();
  }

  async _say(run, text) {
    // What came while it thought isn't lost: it is answered next.
    const mine = { text, at: this.now() };
    run.mine = [...run.mine, mine];
    try {
      // Once more when it surely didn't go (it failed before Send was pressed): WhatsApp may only have been slow.
      await this.send(text).catch(async (err) => { if (!err.unsent || this.run !== run) throw err; await this.send(text); });
      mine.at = this.now();
      run.answers = [...run.answers, this.now()];
      run.total += 1;
    } catch (err) {
      run.mine = run.mine.filter((x) => x !== mine);
      if (this.run === run) this.stop(`The answer couldn't be sent: ${err.message}`);
    }
  }
}

module.exports = { WhatsAppTalk, NOT_OWN, newer, shows, bare, plain, wantsTalk, ENDS };
