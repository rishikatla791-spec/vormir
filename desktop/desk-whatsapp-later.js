/* A WhatsApp message sent later: "send Vishnu a WhatsApp message at 9:30 pm: happy birthday!".

   Only the user's own words in Vormir set one: words that ask for a message, to a person they address, with a clear
   time outside the message (desk-whatsapp-when.js); the time Helios gives has to be that one, ahead, within 30 days.
   One message a request, set or sent (desk-whatsapp-send.js shares the count). Kept in a file, so it outlives a
   restart; saved before it counts as set. At its time it is sent once through the one-message sender, which checks
   everything again for that request: the person, the lock "only me", the whole chat name right before Send. Desktop has
   to be on; while WhatsApp or the desktop is busy it waits, but never more than a few minutes: it is never sent late,
   never tried again by itself, and the user is told what happened either way, "it may have gone" included. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { askedToSend, oneLine, LONGEST } = require("./desk-whatsapp-send");
const { asksLater, sameAs, whenOf, dayTime } = require("./desk-whatsapp-when");
const { asHelios } = require("./desk-consent");

const TICK_MS = 30e3;                       // it looks again at least this often: sleep and clock changes are caught
const LATE_MS = 10 * 60e3;                  // later than this, it isn't sent
const LONGEST_AHEAD_MS = 30 * 24 * 3600e3;
const MOST = 20;
const ASKS_CANCEL = /\b(?:cancel|don'?t send|do not send|stop|remove|delete|unschedule|forget)\b|\bvaddu\b|\baapu\b|ఆపు|వద్దు|రద్దు/i;
const LOCKED = "The user's lock \"only me\" is on, so Vormir sends WhatsApp messages only to them. Tell them that if they write \"you can send messages to others\" in Vormir it switches off; then ask again.";
const asking = (why) => Object.assign(new Error(why), { ask: true });
// What Vormir tells Helios is written for Helios; what the user is told leaves out "ask the user".
const forUser = (why) => String(why).replace(/\s*Nothing was sent[^.]*\.?\s*$/s, "").replace(/\s*(?:Ask|Tell) the user[^.]*\.?/g, "").trim();

// What is kept: only these fields, of the right kinds; anything else in the file is dropped.
const kept = (x) => x && Number.isFinite(x.at) && typeof x.id === "string" && typeof x.words === "string" && typeof x.text === "string"
  && x.contact && typeof x.contact.name === "string" && typeof (x.contact.phone ?? "") === "string" && typeof (x.owner ?? "") === "string"
  && (x.state === undefined || x.state === "sending");

class WhatsAppLater {
  /** file(): where they are kept; send(args): the one-message sender's send; consent: the user's words (desk-consent.js);
      tell(text): tell the user; talking(): is WhatsApp busy; idle(): is the desktop free (no task, not paused);
      desktopOn(): is Desktop on; alsoUsed(): the request the one-message sender sent in. */
  constructor({ file, send, consent, tell, talking = () => false, idle = () => true, desktopOn = () => true, alsoUsed = () => null,
    now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout }) {
    Object.assign(this, { file, sendNow: send, consent, tell, talking, idle, desktopOn, alsoUsed, now, setTimer, clearTimer,
      all: null, timers: new Map(), held: new Set(), listed: null, setFor: null, queue: Promise.resolve(), started: false });
  }

  /** Read what was kept, and wait for each. Called once when Vormir starts. */
  start() {
    if (this.started) return;
    this.started = true;
    for (const x of this._load()) {
      // Vormir stopped while sending it: it may have gone. Never tried again.
      if (x.state === "sending") { this._forget(x.id); this.tell(`The WhatsApp message to ${this._who(x)} set for ${dayTime(x.at)} may or may not have gone: Vormir stopped while sending it. Look at the chat; it isn't sent again.`); continue; }
      this._arm(x);
    }
  }
  list() { return this._load().map((x) => ({ ...x, contact: { ...x.contact } })); }
  describe() {
    const all = this._load();
    this.listed = all.map((x) => x.id);
    if (!all.length) return "No WhatsApp messages are waiting to be sent.";
    return all.map((x, i) => `${i + 1}. to ${this._who(x)} at ${dayTime(x.at)}: "${x.text}"`).join("\n");
  }
  /** n: its number in the list shown last (describe), so that a message sent meanwhile never shifts which one goes;
      words: the user's own, which have to ask for it. */
  cancel(n, words = "") {
    if (!ASKS_CANCEL.test(String(words))) throw new Error("The user's own words didn't ask to cancel a message. Nothing was cancelled.");
    if (!this.listed) throw new Error("List the messages first (action list), then cancel one by its number there.");
    const id = this.listed[Number(n) - 1], x = id && this._load().find((y) => y.id === id);
    if (!Number.isInteger(Number(n)) || !x) throw new Error(`There is no message ${n} waiting now. ${this.describe()}`);
    this._forget(id);
    return `Cancelled: the message to ${this._who(x)} at ${dayTime(x.at)}. Nothing will be sent.`;
  }

  /** words: the user's own words; contact: { name, phone }; text; at: local "YYYY-MM-DDTHH:MM"; owner. -> { when } */
  async add({ words, contact = {}, text, at, owner = "" }) {
    const said = String(words || ""), request = this.consent.request;
    // The same checks as sending now: their words ask for a message, to the person they address, not a read.
    askedToSend(said, contact, this.consent);
    const asked = asksLater(said);
    if (!asked) throw asking("The user's own words didn't say clearly when to send it: a time like 9:30 pm or \"in 20 minutes\", before the message. Ask them when; or, to send it now, use whatsapp_send.");
    const when = whenOf(at), now = this.now();
    if (when === null) throw new Error("Give at: the local date and time to send it, like 2026-12-23T21:30, with no zone.");
    if (when <= now) throw new Error(`${dayTime(when)} is already past. Ask the user for a time ahead.`);
    if (when - now > LONGEST_AHEAD_MS) throw new Error("That is more than 30 days ahead. Vormir keeps messages for at most 30 days.");
    if (!sameAs(asked, when, now)) throw new Error(`${dayTime(when)} isn't the time in the user's words. Give at as they said it, worked out from today's date.`);
    const message = oneLine(text);
    if (!message) throw new Error("Give text: the message to send.");
    if (message.length > LONGEST) throw new Error(`The message is longer than ${LONGEST} characters. Make it shorter.`);
    if (this.consent.onlyMe()) throw Object.assign(new Error(LOCKED), { locked: true });
    if (this.setFor === request) throw new Error("Vormir already set one message for this request. Nothing more was set.");
    if (this.alsoUsed() === request) throw new Error("Vormir already sent a message in this request. Nothing was set for later.");
    const all = this._load();
    if (all.length >= MOST) throw new Error(`${MOST} messages are waiting already. Cancel one first.`);
    const x = { id: `${now}-${Math.random().toString(36).slice(2, 8)}`, words: said, contact: { name: String(contact.name || ""), phone: String(contact.phone || "") }, text: message, at: when, owner: String(owner || "") };
    // Kept on disk first: only then is it set.
    this._save([...all, x]);
    this.setFor = request;
    this._arm(x);
    // Vormir says it itself, so what was set is never only what Helios says.
    this.tell(`Set: a WhatsApp message to ${this._who(x)} on ${dayTime(when)}: "${message}". Cancel it in Vormir if you change your mind.`);
    return { when: dayTime(when) };
  }

  _who(x) { return x.contact.name || `+${x.contact.phone}`; }
  _load() {
    if (this.all) return this.all;
    let read = [];
    const file = this.file();
    try { read = JSON.parse(fs.readFileSync(file, "utf8")); }
    catch (err) {
      if (err.code !== "ENOENT") {
        // Never dropped quietly: set aside, and the user is told.
        try { fs.renameSync(file, `${file}.unreadable-${this.now()}`); } catch { /* it stays where it is */ }
        this.tell(`Vormir couldn't read its list of WhatsApp messages to send later (${err.message}), so none of them will be sent. It was set aside next to the list; ask again for any you still want.`);
      }
    }
    this.all = Array.isArray(read) ? read.filter(kept).slice(0, MOST) : [];
    return this.all;
  }
  /** Writes the whole list, then (only then) holds it as the list. */
  _save(list) {
    const file = this.file(), part = `${file}.part`;
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(part, JSON.stringify(list)); fs.renameSync(part, file); }
    catch (err) { throw new Error(`The message couldn't be kept, so it isn't set: ${err.message}`); }
    this.all = list;
  }
  _forget(id) {
    if (this.timers.has(id)) { this.clearTimer(this.timers.get(id)); this.timers.delete(id); }
    this.held.delete(id);
    const rest = this._load().filter((x) => x.id !== id);
    try { this._save(rest); } catch (err) { this.all = rest; console.error(err.message); }
  }
  _arm(x, wait = Math.min(Math.max(0, x.at - this.now()), TICK_MS)) {
    if (this.timers.has(x.id)) this.clearTimer(this.timers.get(x.id));
    // Sent because the user asked, at its time: not as a step of whatever Helios is doing then. One at a time.
    this.timers.set(x.id, this.setTimer(() => (this.queue = this.queue.then(() => asHelios.run(false, () => this._due(x.id))).catch((err) => console.error(err.message))), wait));
  }
  async _due(id) {
    const x = this._load().find((y) => y.id === id);
    if (!x || x.state === "sending") return;               // cancelled, or already going
    const now = this.now();
    if (x.at > now) { this._arm(x); return; }               // not yet: looks again
    const who = this._who(x), set = dayTime(x.at);
    const not = (why) => { this._forget(id); this.tell(`The WhatsApp message to ${who} wasn't sent (set for ${set}): ${why}`); };
    const late = now - x.at > LATE_MS;
    if (late && this.held.has(id)) return not("WhatsApp or the desktop stayed busy (a conversation, a read, or a task) until it was too late, and it is never sent late. Ask again to send it now.");
    if (late) return not("Vormir wasn't running then (or the PC was asleep), and it is never sent late. Ask again to send it now.");
    if (!this.desktopOn()) return not("Desktop is switched off in Vormir.");
    if (this.consent.onlyMe()) return not("the lock \"only me\" is on.");
    // Busy: it waits a little, within its few minutes.
    if (this.talking() || !this.idle()) { this.held.add(id); this.timers.delete(id); this._arm(x, TICK_MS); return; }
    // Marked as going before anything is tried: if Vormir stops now, it is never sent again, and the user is told.
    try { this._save(this._load().map((y) => (y.id === id ? { ...y, state: "sending" } : y))); }
    catch (err) { return not(`Vormir couldn't update its list (${err.message}), so it wasn't sent, rather than risk sending it twice.`); }
    this.timers.delete(id);
    this.held.delete(id);
    // Its own request, with its own words: not whatever the user is asking at that moment. The lock is read live.
    const consent = { onlyMe: () => this.consent.onlyMe(), readOnly: false, request: `later:${x.id}`, text: x.words };
    let told;
    try {
      const r = await this.sendNow({ words: x.words, contact: x.contact, text: x.text, owner: x.owner, consent });
      told = `Sent the WhatsApp message to ${r.name} set for ${set}: "${r.text}"`;
    } catch (err) {
      told = err.maybeSent ? `The WhatsApp message to ${who} set for ${set} may or may not have gone: Send was pressed, but WhatsApp didn't show it as sent. Look at the chat; it isn't sent again.`
        : `The WhatsApp message to ${who} wasn't sent (set for ${set}): ${err.locked ? "the lock \"only me\" is on." : forUser(err.message)}`;
    }
    this._forget(id);
    this.tell(told);
  }
}

module.exports = { WhatsAppLater, ASKS_CANCEL };
