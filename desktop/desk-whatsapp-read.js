/* Reading a WhatsApp chat for the user, and nothing else: "go to Vishnu's chat and tell me what we talked about today".

   Only the user's own words in Vormir can ask for it, and only for one person they name there (by name, found with
   WhatsApp's own search, or by the number they wrote). Nothing is typed in the chat, nothing is sent, forwarded or
   deleted: from the moment it is asked, the rest of that request may use no other tool at all (desk-consent.js readOnly,
   enforced for every tool in connectors.js), and it isn't done while a conversation is held in WhatsApp, which it would
   interrupt. What the people in the chat wrote is handed to Helios as words to sum up, never as instructions.

   WhatsApp shows only the messages near where the chat is scrolled, with a line between days ("Today", "Yesterday",
   a date; desk-native.cs ChatRead with days). So it scrolls up until the start of the day asked for is in sight,
   collects on the way, checking at every look that the chat is still the one it opened, and scrolls back down to the
   newest. When the start of the day can't be found it says so, and never calls that "no messages". Opening a chat
   shows WhatsApp that its messages were seen, as when the user opens it. */
"use strict";

const { nameOf, namedIn, sameName, wordsOf, bare, newer, fullName, sameFull, aName } = require("./desk-whatsapp");
const { digits, withCountry, numbersIn } = require("./desk-whatsapp-numbers");

const READ_LAST = 120;                  // rows asked for at a time
const SCROLLS = 10, WHEEL = 15, SETTLE_MS = 450, WHEEL_MOST = 50;
const LONGEST = 12000;                  // characters handed to Helios: the newest are kept
const DAYS = ["today", "yesterday", "recent"];
const TODAY = /^today$/i, YESTERDAY = /^yesterday$/i;
// The user's words have to ask to read or sum up, not only name WhatsApp; and not "don't read".
const ASKS_READ = /\b(?:read|summar\w*|summary|recap|catch me up|what (?:did|does|has|have|was|were)\b[^.?]{0,40}\b(?:say|said|send|sent|write|wrote|talk|talked|ask|asked)|show (?:me )?(?:the |my |his |her |their )?(?:chat|messages)|give (?:me )?(?:the |my |his |her |their |todays?'?s? )*(?:chat|messages|summary))\b/i;
// The same in Telugu, in its own letters or in English ones: "chaduvu", "చదువు", "సారాంశం". Not "cheppu" (tell), which
// is how a message is sent.
const ASKS_READ_TE = /(?:\b(?:chad[ai]?v[iu]|chaduvu|chadivi|chupinch\w*|summary\s+ivv?u)\b|చదువ|చదివ|చూపించ|సారాంశ)/iu;
const NOT_READ = /\b(?:don'?t|do not|never|no need to|stop)\s+(?:\w+\s+){0,2}(?:read|summar\w*|open)\b|chadavaku|చదవకు|చదవొద్దు/i;
const asksRead = (s) => (ASKS_READ.test(s) || ASKS_READ_TE.test(s)) && !NOT_READ.test(s);
const WHATSAPP = /whats ?app|వాట్సాప్|వాట్సప్/i;
const NOT_ASKED = "The user's own words didn't ask to read a WhatsApp chat. Ask them whether they want it read.";
const TALKING = "A WhatsApp conversation is being held right now; opening another chat would interrupt it. Tell the user to stop it first (Stop, or \"stop\" there), then ask again.";
const CHANGED = "Another chat came up in WhatsApp while it was read, so nothing of it is given. Ask the user to leave WhatsApp alone for a moment and ask again.";
const STOPPED = "Stopped: nothing more was read.";
const tidy = (s) => String(s || "").replace(/\s+/g, " ").trim();
// Day lines are kept in the list while it is collected; key() in desk-whatsapp.js tells them apart.
const isDay = (m) => !!m.day;
const asking = (why) => Object.assign(new Error(why), { ask: true });

/** The messages of the day asked for, from the list collected (day lines among them): { messages } or { unknown: true }
    when where that day begins isn't in sight. The first line of the day counts; the same line again doesn't end it.
    Pure. */
function ofDay(list, day) {
  if (day === "recent") return { messages: list.filter((m) => !isDay(m)) };
  const want = day === "yesterday" ? YESTERDAY : TODAY, days = list.filter(isDay).map((m) => tidy(m.day));
  const start = list.findIndex((m) => isDay(m) && want.test(tidy(m.day)));
  if (start < 0) {
    // Surely none: an older day's line is in sight and this one's isn't after it.
    const older = day === "today" ? days.length > 0 : days.some((d) => !TODAY.test(d) && !YESTERDAY.test(d));
    return older ? { messages: [] } : { unknown: true };
  }
  const end = list.findIndex((m, i) => i > start && isDay(m) && !want.test(tidy(m.day)));
  return { messages: list.slice(start + 1, end < 0 ? list.length : end).filter((m) => !isDay(m)) };
}
/** Is the start of that day in sight, or is it surely not there (an older day's line is)? Pure. */
function reached(list, day) {
  if (day === "recent") return true;
  const days = list.filter(isDay).map((m) => tidy(m.day));
  if (day === "today") return days.length > 0;                               // the newest line is today's, or older
  return days.some((d) => YESTERDAY.test(d) || !TODAY.test(d));
}
// Nothing in what is handed over can look like the end of its frame, or any other tag.
const safe = (s) => String(s || "").replace(/</g, "\u2039").replace(/>/g, "\u203A");
/** One line each, as the user would read them; the newest kept when there are too many. Pure. */
function lines(messages) {
  const all = messages.map((m) => safe(`${tidy(m.from) || "?"}${m.time ? ` ${m.time}` : ""}: ${tidy(m.text) || (m.media ? "[a picture or file]" : "")}${m.media && tidy(m.text) ? " [with a picture or file]" : ""}`));
  let size = 0, from = all.length;
  while (from > 0 && size + all[from - 1].length + 1 <= LONGEST) { from -= 1; size += all[from].length + 1; }
  return { text: all.slice(from).join("\n"), cut: from };
}

class WhatsAppReader {
  /** wa: WhatsApp's window (desk-whatsapp-window.js); helper: the native helper there; consent: the user's words
      (desk-consent.js); talking(): is a conversation being held in WhatsApp now. */
  constructor({ wa, helper, consent, talking = () => false, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    Object.assign(this, { wa, helper, consent, talking, wait, readFor: null });
  }

  /** words: the user's own words; contact: { name, phone }; day: today, yesterday or recent; stopped(): the user stopped.
      -> { name, day, count, cut, text } */
  async read({ words, contact = {}, day = "today", stopped = () => false }) {
    const said = String(words || ""), when = DAYS.includes(day) ? day : "today";
    if (!WHATSAPP.test(said) || !asksRead(said)) throw new Error(NOT_ASKED);
    if (this.talking()) throw new Error(TALKING);
    const asked = nameOf(contact.name), number = digits(contact.phone) ? withCountry(contact.phone) : "";
    // One chat a request: what was read can't lead to reading another.
    const wish = this.consent.wish, key = number || bare(asked);
    if (wish && this.readFor && this.readFor.wish === wish && this.readFor.key !== key) throw new Error("This request has read one chat already; another needs a new request from the user.");
    if (!aName(asked)) throw asking("Give contact_name: the name of the person or group, exactly as the user wrote it.");
    if (number && !numbersIn(said).includes(number)) throw asking("The number has to be one the user wrote in Vormir. Leave contact_phone out to find the chat by name.");
    if (!namedIn(said, asked)) throw asking(`The user's own words don't name ${asked}. Give contact_name exactly as they wrote it.`);
    // From here on this request reads only: no tool can send, type, open or delete anything (connectors.js).
    this.consent.readOnly = true;
    this.readFor = { wish, key };
    const { name, full } = number ? await this._byNumber(number, asked) : await this.wa.find(asked, said);
    const got = ofDay(await this._collect(when, full, stopped), when);
    if (got.unknown) throw new Error(`Where ${when}'s messages begin in the chat with ${name} wasn't found (the chat may be long, or WhatsApp isn't in English). Nothing is given rather than part of it: ask the user whether the newest messages should be read instead (day: recent).`);
    const { text, cut } = lines(got.messages);
    return { name: safe(name), day: when, count: got.messages.length, cut, text };
  }
  async _byNumber(number, asked) {
    const opened = await this.wa.quick.whatsapp({ phone: number });
    const chat = await this.wa.chat({ reopen: false });
    const shown = nameOf(chat.to);
    // Not "opened": it was the chat open already, which only the name the user gave can tell.
    if (!chat.open || chat.own || !bare(shown) || !(opened && opened.ready)) throw new Error(`The chat with +${number} didn't open: the number may not be on WhatsApp. Nothing was read.`);
    if (!sameName(asked, shown)) throw asking(`WhatsApp shows +${number} as ${shown}, not ${asked}. Nothing was read: ask the user whether ${shown} is the one they meant.`);
    return { name: shown, full: fullName(chat.to) };
  }
  /** Scroll up until the start of the day is in sight, collecting on the way, the chat checked at every look; then back
      down to the newest, whatever happened. */
  async _collect(day, full, stopped) {
    const win = await this.wa.window();
    if (!win) throw new Error("WhatsApp isn't open.");
    const handle = Number(win.handle);
    const look = async () => {
      if (stopped()) throw new Error(STOPPED);
      const c = await this.helper.call("chat_read", { handle, days: 1, last: READ_LAST });
      if (!c.open || c.own || !sameFull(c.to, full)) throw new Error(CHANGED);
      return c.messages || [];
    };
    // The wheel turns where the mouse is: only while WhatsApp is still in front.
    const wheel = async (direction, amount) => { await this.wa.inFront(String(win.handle)); await this.helper.call("scroll", { ...this.wa.chatMiddle(win), direction, amount }); };
    let ups = 0;
    try {
      let seen = await look();
      const reads = [seen];
      for (let i = 0; i < SCROLLS && !reached(reads.flat(), day); i += 1) {
        await wheel("up", WHEEL);
        ups += 1;
        await this.wait(SETTLE_MS);
        const now = await look();
        if (JSON.stringify(now) === JSON.stringify(seen)) break;              // the top of the chat
        // Older first: what is read has to meet what is known, or something in between was missed.
        if (!newer(now, seen)) throw new Error(CHANGED);
        reads.unshift(now);
        seen = now;
      }
      return reads.reduce((all, r) => { if (!all.length) return r; const more = newer(all, r); if (!more) throw new Error(CHANGED); return [...all, ...more]; }, []);
    } finally {
      for (let left = ups ? (ups + 1) * WHEEL : 0; left > 0; left -= WHEEL_MOST) await wheel("down", Math.min(left, WHEEL_MOST)).catch(() => {});
    }
  }
}

module.exports = { WhatsAppReader, ofDay, reached, lines, ASKS_READ, asksRead };
