/* One WhatsApp message to someone the user named: "send Vishnu a WhatsApp message: I'll be late".

   Only the user's own words in Vormir can ask for it: a request to send (not a question about messages, not "don't"),
   addressed to a person they name there ("send Vishnu", "to Vishnu", "Vishnu ki"; a name only inside the message isn't
   whom it goes to), found with WhatsApp's own search or by the number they wrote, with their lock "only me" off. One
   message a request, one at a time, never while a conversation is held in WhatsApp or a chat is read, never in a request
   that asks to read. Only a piece of the user's own words, exactly as they wrote it, goes as it is; anything else Helios
   wrote goes signed as Vormir's, so nobody takes it for the user's. Right before Send it checks again that the chat is
   the whole name found, the lock is still off and the user wrote nothing new meanwhile (desk-whatsapp-window.js write).
   Posing as the user is not this: it is asked for apart. */
"use strict";

const { nameOf, wordsOf, namedIn, sameFull, bare, plain, aName } = require("./desk-whatsapp");
const { digits, withCountry, numbersIn, openNumber } = require("./desk-whatsapp-numbers");
const { asHelios } = require("./desk-consent");
const { asksRead } = require("./desk-whatsapp-read");

const LONGEST = 1000;
// Curly quotes as plain ones, so that "don’t" is "don't".
const straight = (s) => String(s || "").normalize("NFKC").replace(/[\u2018\u2019\u02BC\u2032]/g, "'").replace(/[\u201C\u201D]/g, "\"");
// The user's words have to ask to send something on WhatsApp: in English, or Telugu in either letters.
const WHATSAPP = /whats ?app|వాట్సాప్|వాట్సప్/i;
const ASKS_SEND = /(?:\b(?:send|tell(?!\s+(?:me|us)\b)|message|msg|text|inform|let \S+ know|say|reply|ping|wish|pampu|pampinchu|pampandi|cheppu|chepu|cheppandi|pettu|cheyyi|chey|chesi)\b|పంపు|పంపించు|చెప్పు|చెప్పండి|పెట్టు|చేయి)/iu;
const NOT_SEND = /\b(?:don'?t|dont|do not|never|no need to|won'?t|will not|shouldn'?t|should not|not)\s+(?:\w+\s+){0,2}(?:send|tell|message|msg|text|reply|ping|whatsapp|inform)\b|\bsend nothing\b|\bnothing to\b|pampaku|pampavaddu|pampoddu|cheppaku|cheppoddu|పంపకు|పంపొద్దు|చెప్పకు|చెప్పొద్దు/i;
// A question about messages ("did Vishnu message me?", "how do I send..."), not a request to send one.
const QUESTION = /^\s*(?:did|does|do|has|have|had|was|were|is|are|am|how|why|when|where|who|whom|which|what|check|see if|find out|whether)\b/i;
// Never by this: deleting, forwarding and the like.
const OTHER_THING = /\b(?:delete|remove|forward|block|archive|clear|unsend|mute|report)\b/i;
// Whom a message goes to: right after a word that sends, or "to"; or before "ki", "ku", "tho" in Telugu.
const SENDS_TO = new Set(["send", "tell", "message", "msg", "text", "ping", "inform", "wish", "remind", "ask", "whatsapp", "to", "let", "reply", "write"]);
const TO_THEM = new Set(["ki", "ku", "kii", "tho", "కి", "కు", "తో"]);
// Where the message itself begins: after a colon, "that", "saying"; or, in Telugu, it comes before "ani".
const MESSAGE_STARTS = /:|\bthat\b|\bsaying\b|\bsays\b/i;
const NOT_ASKED = "The user's own words didn't ask to send a WhatsApp message. Ask them whether they want one sent.";
const TALKING = "WhatsApp is busy: a conversation is being held, or a chat is being read or written in. Sending now would interrupt it. Tell the user to stop it first, then ask again.";
const LOCKED = "The user's lock \"only me\" is on, so Vormir sends WhatsApp messages only to them. Tell them that if they write \"you can send messages to others\" in Vormir it switches off, and this message is then sent at once.";
const asking = (why) => Object.assign(new Error(why), { ask: true });
// One line: in WhatsApp's box a new line is Enter, and a Tab moves away from it. Neither is typed.
const oneLine = (s) => String(s || "").replace(/[\s\p{Cc}\u2028\u2029]+/gu, " ").trim();
const tokens = (s) => straight(s).toLowerCase().split(/[^\p{L}\p{M}\p{N}']+/u).map((w) => bare(w.replace(/'s$/, ""))).filter(Boolean);
const loose = (s) => oneLine(straight(s)).toLowerCase();

/** Is the message a piece of the user's own words, exactly as they wrote it (case and spacing aside)? Then it is theirs
    and goes as it is; "I am coming" out of "I am not coming" isn't. Pure. */
const ownWords = (said, text) => { const t = loose(text); return t.length > 0 && loose(said).includes(t); };

/** Do the user's words send the message TO this name: "send Vishnu", "to Vishnu", "Vishnu ki"? A name only inside the
    message ("tell Vishnu that Priya is late") isn't whom it goes to. Pure. */
function addressed(said, name) {
  const cut = straight(said).search(MESSAGE_STARTS), head = tokens(cut < 0 ? said : straight(said).slice(0, cut)), all = tokens(said), w = wordsOf(name);
  if (!w.length) return false;
  const at = (list) => list.map((_, i) => i).filter((i) => w.every((x, k) => list[i + k] === x));
  // Telugu puts the message before "ani" and the person first, with "ki": that is looked for in all the words.
  return at(head).some((i) => SENDS_TO.has(head[i - 1]) || SENDS_TO.has(head[i - 2]) && head[i - 1] === "to")
    || at(all).some((i) => TO_THEM.has(all[i + w.length]));
}

/** Do the user's own words ask for a WhatsApp message to this person? -> { asked, number }, or it throws why not.
    consent: their request (desk-consent.js). */
function askedToSend(words, contact, consent) {
  const said = straight(words);
  if (!WHATSAPP.test(said) || !ASKS_SEND.test(said) || NOT_SEND.test(said) || QUESTION.test(said) || OTHER_THING.test(said)) throw new Error(NOT_ASKED);
  // Reading is the safe one: "tell me what Vishnu said" reads, it never sends.
  if (consent.readOnly || asksRead(said)) throw new Error("Not sent: this request asked to read WhatsApp. The user can ask for a message in a new one.");
  const asked = nameOf(contact.name), number = digits(contact.phone) ? withCountry(contact.phone) : "";
  if (!aName(asked)) throw asking("Give contact_name: the name of the person, exactly as the user wrote it.");
  if (number && !numbersIn(said).includes(number)) throw asking("The number has to be one the user wrote in Vormir. Leave contact_phone out to find the person by name.");
  if (!number && !namedIn(said, asked)) throw asking(`The user's own words don't name ${asked}. Give contact_name exactly as they wrote it.`);
  if (!number && !addressed(said, asked)) throw asking(`In the user's words ${asked} isn't whom the message is for. Ask them whom to send it to.`);
  return { asked, number };
}

class WhatsAppSender {
  /** wa: a WhatsApp window of its own (desk-whatsapp-window.js), so that what it checks never mixes with a conversation's;
      consent: the user's words (desk-consent.js); talking(): is WhatsApp busy with a conversation or a read. */
  constructor({ wa, consent, talking = () => false }) { Object.assign(this, { wa, consent, talking, sentFor: null, busy: false }); }

  /** words: the user's own words; contact: { name, phone }; text: the message; owner: the user's first name.
      -> { name, text, own } */
  async send({ words, contact = {}, text, owner = "" }) {
    // One at a time: two at once would share the one window. Taken before anything waits.
    if (this.busy) throw new Error("Vormir is already sending a WhatsApp message. One at a time: nothing more was sent.");
    this.busy = true;
    try { return await this._send({ words, contact, text, owner }); } finally { this.busy = false; }
  }
  async _send({ words, contact, text, owner }) {
    const said = String(words || ""), request = this.consent.request, typed = this.consent.text;
    const { asked, number } = askedToSend(said, contact, this.consent);
    if (this.sentFor === request) throw new Error("Vormir already tried one message in this request: it went, or may have. Nothing more is sent in it.");
    if (this.talking()) throw new Error(TALKING);
    const message = oneLine(text);
    if (!message) throw new Error("Give text: the message to send.");
    if (message.length > LONGEST) throw new Error(`The message is longer than ${LONGEST} characters. Nothing was sent: make it shorter.`);
    if (this.consent.onlyMe()) throw Object.assign(new Error(LOCKED), { locked: true });
    const { name, full } = number ? await openNumber(this.wa, number, asked) : await this.wa.find(asked, said);
    // Finding them takes a while: the lock may have been switched on meanwhile.
    if (this.consent.onlyMe()) throw Object.assign(new Error(LOCKED), { locked: true });
    const own = ownWords(said, message), who = nameOf(owner);
    const body = own ? message : `${plain(message)} (Sent by Vormir, ${who ? `${who}'s` : "the user's"} AI assistant.)`;
    // Checked right before Send, and before trying again: the chat, the lock, and that the user wrote nothing since.
    this.wa.right = (c) => {
      this.wa.wrong = this.consent.onlyMe() ? "the lock \"only me\" was switched on." : this.consent.request !== request || this.consent.text !== typed
        ? "the user wrote again meanwhile." : `the chat with ${name} isn't the one that is open.`;
      return !this.consent.onlyMe() && this.consent.request === request && this.consent.text === typed && !c.own && sameFull(c.to, full);
    };
    this.sentFor = request;
    // Sent because the user asked, not because Helios did: once more only when Send surely wasn't pressed.
    try {
      await asHelios.run(false, () => this.wa.write(body).catch((err) => { if (!err.unsent) throw err; return this.wa.write(body); }));
    } catch (err) {
      if (err.unsent) { this.sentFor = null; throw Object.assign(new Error(`Not sent: ${err.message}`), { unsent: true }); }
      throw new Error(`Send was pressed, but WhatsApp didn't show it as sent (${err.message}): it may have gone. Don't send it again; tell the user to look at the chat with ${name}.`);
    }
    return { name, text: body, own };
  }
}

module.exports = { WhatsAppSender, ownWords, addressed, askedToSend, oneLine, straight, WHATSAPP, LONGEST };
