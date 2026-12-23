/* A conversation on WhatsApp, which Vormir begins itself: in the user's chat with themselves, where they write from their
   phone; or with one person the user named in Vormir, by number.

     start() -- the right chat? -- Vormir's first message -- watch -- a new message -- think(text) -- send(reply) -- ... stop()

   The rules (skills/whatsapp-talk/SKILL.md says them all):
   - Only the chat it was started in: the user's own ("Message yourself" in WhatsApp's own heading, desk-native.cs
     ChatRead), or the one with the person they named, by number, opened by that number. Looked at again before every Send.
   - It begins: the first message says it is Vormir, an AI, and how to end it. With another person it never poses as the user,
     unless the user's own words asked for that one person (asMe, desk-talk-here.js). Then it writes as them, in their way,
     but never lies when asked whether it is an AI, never writes money, numbers, codes or links in their name, and stops the
     moment the user writes in that chat themselves.
   - It ends when they write stop or bye, after a goodbye; on Stop in Vormir; after an hour of silence; when the chat can't
     be seen for a minute; when more is answered than people write.
   - What is written there is only conversation. In the user's own chat it may ask Helios for things, but never to send to
     others or to delete (desk-consent.js); another person's words allow nothing at all (desk-talk-here.js).

   In the user's own chat both sides write from one account, so a message is Vormir's when it is what Vormir just sent.
   With another person WhatsApp says who wrote each one. Nothing here touches a window: read, send and think are given, so
   all of it is tested without WhatsApp. */
"use strict";

const EVERY_MS = 1500;
const MORE_MS = 1200;                    // another line may follow: people write in pieces
const SILENT_MS = 60 * 60000;            // nobody wrote for an hour: it ends by itself
const PATIENT_MS = 10 * 60 * 1000;       // how long an answer waits while the user is busy at the PC
const TROUBLE = 40;                      // looks that failed in a row: at least a minute
const MANY = { answers: 15, ms: 3 * 60000 };      // more than a person writes: something answers itself
const LONGEST = 1500;
const ECHO_MS = 2 * 60000;               // by then WhatsApp shows what was sent
const LOST = 5;                          // looks at a list that has nothing of the one before
const ENDS = /^(?:ok(?:ay)?[, ]+)?(?:stop|stop (?:it|now|chatting|chat|the chat|talking|replying)|end (?:the )?(?:chat|conversation)|that'?s all|bye|bye bye|good ?bye|good ?night|exit|quit)(?:[, ]+(?:vormir|now|thanks?|thank you))*[.! ]*$/i;
// Another person may opt out in any words: a stop or a goodbye anywhere in what they write ends it.
const THEY_END = /\b(?:bye|goodbye|good ?night|stop|quit|exit|unsubscribe|leave me alone|(?:don'?t|do not) (?:message|text|write(?: to)?) me)\b/i;
const BY_PHONE = "You ended it on WhatsApp.";
const TOOK = (run) => `You wrote in the chat with ${nameOf(run.contact.name)} yourself, so Vormir stopped and left it to you.`;
const SORRY_THEM = "Sorry, I can only chat here.";
const NOT_OWN = "That isn't the user's own chat. Vormir only holds a conversation by itself in the chat WhatsApp calls \"Message yourself\", never with other people.";
const GOODBYE = "Okay, I'll stop here. Ask me in Vormir when you want to chat again.";
const ASK = "What's on your mind?", ASK_THEM = "How's your day going?";
// As the user (asMe): what is said instead of what can't be.
const HOLD_ON = "Let me check and get back to you.", LATER_ME = "Give me a bit, I'll get back to you.";
const STYLE_LINES = 8, STYLE_LONGEST = 200, SAID_KEPT = 50;
const NAME_LONGEST = 40, FIRST_LONGEST = 300;

const tidy = (s) => String(s || "").replace(/\s+/g, " ").trim();
// The user's own words have to ask for it: Vormir then answers there by itself, without asking again. Any of their usual
// words for it ("msg sainath", "talk to him", "vishnu tho matladu"), and WhatsApp named, or else the person it is with:
// there is nowhere else Vormir could chat with Sainath. confirmed: they answered yes when Vormir asked if they want one.
const TALK = /\b(?:chat|chatting|talk|talking|convo|conversation|converse|reply|replying|respond|answer|answering|msg|message|messaging|text|texting|ping|dm|speak|matladu|matlaadu|matladandi|baat)\b/i;
const NOT_TALK = /\b(?:don'?t|do not|dont|stop|never|no need to)\b[^.]{0,30}\b(?:chat|talk|reply|answer|msg|message|text|ping|dm|speak)/i;
const wantsTalk = (words, name = "", { confirmed = false } = {}) => (TALK.test(words) || confirmed) && !NOT_TALK.test(words)
  && (/whats ?app/i.test(words) || (aName(name) && namedIn(words, name)));
/** A name as WhatsApp shows it (or the number, when it has none), safe inside a sentence: letters, digits, spaces and a few marks. */
const nameOf = (s) => tidy(String(s || "").replace(/^type a message( to)?/i, "").replace(/[^\p{L}\p{M}\p{N} .'+\-]/gu, " ")).slice(0, NAME_LONGEST);
const isYou = (m) => /^you$/i.test(tidy(m.from));
// A name, word by word: "Vishnu" is in "Vishnu Kumar", not in "Vishnupriya". Any script: Telugu names too.
const wordsOf = (s) => nameOf(s).split(/\s+/).map(bare).filter(Boolean);
const sameName = (asked, shown) => { const a = wordsOf(asked), b = wordsOf(shown); return a.length > 0 && a.every((w) => b.includes(w)); };
/** Did the user write the name, its words together and in order ("Vishnu Kumar", not "Vishnu ... Kumar")? */
const namedIn = (said, name) => {
  const all = String(said || "").normalize("NFKC").split(/[^\p{L}\p{M}\p{N}]+/u).map(bare).filter(Boolean), w = wordsOf(name);
  return w.length > 0 && all.some((_, i) => w.every((x, k) => all[i + k] === x));
};
// Words that are never a person's name, whatever Helios is told: "open the chat called today".
const NOT_NAMES = new Set(["whatsapp", "chat", "chats", "group", "groups", "message", "messages", "msg", "today", "yesterday", "tomorrow", "my", "me", "mine", "his", "her", "their", "the", "a", "an", "and", "or", "to", "with", "of", "for", "from", "in", "on", "it", "this", "that", "him", "them", "you", "your", "read", "send", "summary", "anyone", "someone", "everyone", "all", "contact", "contacts", "person", "friend"]);
/** Could it be someone's name: a word, and not only words like "my", "chat" or "today"? */
const aName = (name) => { const w = wordsOf(name); return w.length > 0 && !w.every((x) => NOT_NAMES.has(x)); };
/** The whole name a chat shows, emoji and all, uncut: what every Send is checked against. */
const fullName = (s) => tidy(String(s || "").replace(/^type a message( to)?/i, ""));
/** Two whole names are the same one: every letter, emoji, flag and skin tone counts; only case and spacing don't. */
const nameKey = (s) => fullName(s).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\p{Emoji_Component}]+/gu, "");
const sameFull = (a, b) => !!nameKey(a) && nameKey(a) === nameKey(b);
/** Vormir's first message. With another person it says, before anything, that it is Vormir, an AI, writing because the
    user asked: never the user themselves. Both say how to end it. */
function opener({ contact = null, first = "" } = {}) {
  const ask = plain(first).slice(0, FIRST_LONGEST);
  // As the user: their own first words, as Helios wrote them in their way; nothing about Vormir.
  if (contact && contact.asMe) { const hi = `Hi ${nameOf(contact.name)}! ${ASK_THEM}`; return ask ? asUser(ask, hi) : hi; }
  if (!contact) return `Hi, it's Vormir \u{1F44B} I'm here on WhatsApp now. ${ask || ASK} (Write stop or bye vormir whenever you want me to end.)`;
  const owner = nameOf(contact.owner), whose = owner ? `${owner}'s` : "this", who = owner || "its owner";
  return `Hi ${nameOf(contact.name)}! This is Vormir, an AI assistant, writing from ${whose} WhatsApp because ${who} asked me to chat with you. ${ask || ASK_THEM} (Type "bye vormir" whenever you want me to stop.)`;
}
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Is the other person asking whether they talk to an AI, or really to the user? Then it is never denied. When unsure it
    says yes: telling a friend the truth costs only the end of the chat. */
const AI = String.raw`(?:ai|a\.i\.?|bot|robot|chat[\s-]?bot|chatgpt|gpt|gemini|machine|automated|program)`;
const ASKS_AI = [
  new RegExp(String.raw`\b(?:are|r)\s+(?:you|u|ya)\s+(?:even\s+)?(?:an?\s+|the\s+|actually\s+(?:an?\s+)?|an actual\s+|a real\s+)?(?:${AI}|human|real person|person|real)\b`),
  new RegExp(String.raw`\b(?:you'?re|you are|ur|u|ure|youre)\s+(?:an?\s+|the\s+)?${AI}\b`),
  new RegExp(String.raw`^\W*${AI}\W*\?+\W*$`),
  new RegExp(String.raw`\b(?:talking|chatting|speaking|texting)\s+(?:to|with)\s+(?:an?\s+)?(?:${AI}|human|real person)\b`),
  /\bwho am i (?:talking|chatting|speaking|texting)\b|\bwho(?:'s| is)\s+(?:this|typing|replying|texting me|writing to me)\b/,
  new RegExp(String.raw`\b(?:is|r)\s+(?:this|it|that)\s+(?:an?\s+)?${AI}\b`),
  /\bis (?:this|that|it) (?:really |actually )?you\b|\bis that really\b|\bthat you\??$/,
  new RegExp(String.raw`\b${AI}\s*(?:aa|ah|naa?|aaa|ho|hai)\b|\bkya\s+(?:tum|aap|tu)\s+${AI}\b`),
  /\bnuvv?ena\b|\bnuvv?e\s+naa?\b|\bnijam?ga\s+nuvv?e|\bevaru\s+(?:matladutunnaru|type chestunnaru|reply istunnaru|idi)\b|\bmeeru\s+evaru\b/,
  /\u0C2C\u0C3E\u0C1F\u0C4D|\u0C30\u0C4B\u0C2C\u0C4B|\u0C0F\u0C10|\u0C0F\u0C06\u0C2F\u0C3F|\u092C\u0949\u091F|\u0930\u094B\u092C\u094B\u091F/,
];
function asksAi(text, owner = "") {
  const t = tidy(text).toLowerCase().replace(/[\u2018\u2019]/g, "'"), name = nameOf(owner).toLowerCase();
  if (ASKS_AI.some((r) => r.test(t))) return true;
  return !!name && new RegExp(`\\b(?:is (?:this|that|it)|are (?:you|u))\\s+(?:really\\s+|actually\\s+)?(?:you\\s+)?${escape(name)}\\b|\\b${escape(name)}\\W+(?:is )?(?:this|that) you\\b`).test(t);
}
// Their words were about an AI, and the answer dodged or denied it: then too it says the truth.
const ABOUT_AI = new RegExp(String.raw`\b(?:${AI}|human|real)\b|\u0C2C\u0C3E\u0C1F\u0C4D|\u0C30\u0C4B\u0C2C\u0C4B|\u092C\u0949\u091F`);
const DENIES = new RegExp(String.raw`\b(?:not|no|nope|nah|never)\b[^.]{0,24}\b${AI}\b|\bi'?m\s+(?:not\s+)?(?:a\s+)?(?:real|human|a person)\b|\bit'?s\s+(?:really\s+|just\s+)?me\b|\bthis is (?:really )?me\b|\bnene\b|\bnenu\s+ne\b`);
const dodgesAi = (asked, reply) => ABOUT_AI.test(tidy(asked).toLowerCase()) && (bare(reply) === bare(HOLD_ON) || DENIES.test(tidy(reply).toLowerCase()));
/** Money, a number, a code, an address or a link: never written in the user's name, whatever Helios answered. Too much
    is caught rather than too little: the cost is only "Let me check and get back to you". */
const RISKY = [/(?:\d[\s.,()\-]?){3,}/, /\b\d+\s?k\b/, /https?:\/\/|www\./, /\S+@\S+/, /\b[\w-]+\.(?:com|in|ly|me|io|net|org|co|app|link|xyz|site|gg|to)\b/,
  /[\u20B9$\u20AC\u00A3]/, /\b(?:rs|inr|rupees?|rupai|rupaye|bucks|dollars?)\b/, /\b(?:upi|gpay|g pay|phonepe|paytm|neft|imps|ifsc|cvv|otp|password|passcode)\b/,
  /\b(?:pay|paid|transfer|lend|send)\s+(?:you|u|me|it)\b|\bgive\s+(?:you|u)\b/, /\b(?:dabbu|dabbulu|paisa|paisalu|paise|paisa)\b/, /\bbank (?:account|details|transfer)\b|\baccount (?:no|number)\b|\bpin (?:number|code)\b/,
  /\u0C21\u0C2C\u0C4D\u0C2C|\u0C30\u0C42\u0C2A\u0C3E\u0C2F|\u0C2A\u0C48\u0C38|\u0930\u0941\u092A\u092F|\u092A\u0948\u0938/];
const risky = (text) => { const t = String(text || "").toLowerCase(); return RISKY.some((r) => r.test(t)); };
const asUser = (text, fallback) => (risky(text) ? fallback : text);
/** How the user writes to this person: their own last lines in the chat, from before Vormir wrote there. Only their way of
    writing is taken from them (app.py), never what they say. */
const styleOf = (messages) => messages.filter((x) => isYou(x) && tidy(x.text) && !/vormir|\bai assistant\b/i.test(x.text)).slice(-STYLE_LINES).map((x) => tidy(x.text).slice(0, STYLE_LONGEST));

/** When Vormir waited for another person to write first: said once, before its first answer, so that they know who
    answers. */
function introduce(contact) {
  const owner = nameOf(contact.owner);
  return `Hi ${nameOf(contact.name)}! This is Vormir, an AI assistant answering for ${owner || "its owner"}, who asked me to.`;
}
function goodbye(contact) {
  if (!contact) return GOODBYE;
  const owner = nameOf(contact.owner);
  return `Bye ${nameOf(contact.name)}, nice chatting with you! I'm handing WhatsApp back to ${owner || "its owner"} now.`;
}
// A line between days (desk-whatsapp-read.js) is a row of its own.
const key = (m) => `${m.day ? `day:${tidy(m.day)}` : ""}|${m.time}|${m.media ? "+" : ""}|${tidy(m.text)}`;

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
  constructor({ read, send, think, cut = () => {}, free = () => true, ended = () => {}, change = () => {}, now = () => Date.now(), pause = (ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t.unref) t.unref(); }), every = EVERY_MS, more = MORE_MS }) {
    Object.assign(this, { read, send, think, cut, free, ended, change, now, pause, every, more, run: null });
  }
  get on() { return !!this.run; }
  state() { return this.run && { to: this.run.to, answers: this.run.answers.length, total: this.run.total, thinking: this.run.thinking }; }

  /** Begin, in the chat that is open, with Vormir's first message. contact: { name, owner } when it is a chat with another
      person; first: what Vormir asks in its first message. answerLast: the user's last message in their own chat is still
      waiting for an answer, which is then the first thing said. */
  /* waitFirst: nothing is written until they write; then the first answer says who it is. */
  async start({ answerLast = false, contact = null, first = "", waitFirst = false } = {}) {
    this.stop();
    const chat = await this.read();
    if (!chat.open) throw new Error("No WhatsApp chat is open.");
    const run = { to: nameOf(chat.to), contact, known: chat.messages, waiting: [], mine: [], answers: [], total: 0, since: this.now(), heardAt: this.now(), changedAt: 0, bad: 0, lost: 0, thinking: false, listening: false, byPhone: false, asMe: !!(contact && contact.asMe), style: styleOf(chat.messages), unintroduced: !(contact && contact.asMe) && !!(waitFirst && contact), unloaded: !chat.messages.length };
    if (!this._right(run, chat)) throw new Error(contact ? `The chat that is open isn't the one with ${nameOf(contact.name)}.` : NOT_OWN);
    this.run = run;
    const last = chat.messages[chat.messages.length - 1];
    const waits = !contact && answerLast && last && last.text;
    if (waits) { run.waiting = [last]; run.changedAt = this.now(); }
    this.change();
    if (!waits && !waitFirst) {
      await this._say(run, opener({ contact, first }), { patient: false });
      if (this.run !== run) throw new Error("Vormir's first message couldn't be sent, so the conversation didn't begin.");
    }
    this._next(run);
    return this.state();
  }
  /** The chat it was started in: the user's own, or the one with the person they named. */
  // With another person: the whole name, emoji and all, when it is known (desk-talk-here.js), so that a chat saved alike but
  // for an emoji isn't read as theirs.
  _right(run, chat) { return run.contact ? !chat.own && (run.contact.full ? sameFull(chat.to, run.contact.full) : !!bare(nameOf(chat.to)) && bare(nameOf(chat.to)) === bare(nameOf(run.contact.name))) : !!chat.own; }
  _gone(run) { return run.contact ? `The chat with ${nameOf(run.contact.name)} isn't open any more.` : "Your own WhatsApp chat isn't open any more."; }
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
      if (!chat.open || !this._right(run, chat)) throw new Error(this._gone(run));
      run.bad = 0;
    } catch (err) {
      run.bad += 1;
      if (this.run === run && run.bad >= TROUBLE) this.stop(err.message);
      return;
    }
    if (this.run !== run) return;
    this._take(run, chat.messages);
    if (run.userStop) { this.stop("You wrote stop in the chat."); return; }
    if (run.asMe && this._drafting(run, chat)) run.userTook = true;
    if (run.userTook) { this.stop(TOOK(run)); return; }
    // It took a moment to look: a task may have begun meanwhile.
    if (!this.free()) return;
    if (run.waiting.length && this.now() - run.changedAt >= this.more) { await this._answer(run); return; }
    if (!run.waiting.length && this.now() - run.heardAt > SILENT_MS) this.stop("Nobody wrote there for an hour.");
  }

  // New messages, without Vormir's own.
  _take(run, messages) {
    // The chat hadn't shown its messages when it began: what it shows first was there before, and isn't new.
    if (run.unloaded) { if (messages.length) { run.known = messages; run.unloaded = false; if (run.asMe) run.style = styleOf(messages); } return; }
    const fresh = messages.length ? newer(run.known, messages) : null;
    // Nothing of what was known: the chat is still loading, or scrolled. What is in it isn't new.
    if (!fresh && run.lost < LOST) { run.lost += 1; return; }
    run.lost = 0;
    run.known = messages.length ? messages : run.known;
    run.mine = run.mine.filter((x) => this.now() - x.at < ECHO_MS);
    for (const m of fresh || []) {
      const i = run.mine.findIndex((x) => shows(m.text, x.text));
      // With another person, WhatsApp says who wrote it. From this account: Vormir's, or the user's own, which isn't
      // answered but may end it. Theirs is always theirs, even in the words Vormir just used.
      if (run.contact) {
        if (!isYou(m)) { run.waiting = [...run.waiting, m]; run.heardAt = run.changedAt = this.now(); continue; }
        if (i >= 0) run.mine = run.mine.filter((x, k) => k !== i);
        // As the user: anything they write there themselves is them taking over.
        else if (run.asMe) run.userTook = true;
        else if (ENDS.test(tidy(m.text))) run.userStop = true;
        continue;
      }
      if (i >= 0) { run.mine = run.mine.filter((x, k) => k !== i); continue; }
      run.waiting = [...run.waiting, m];
      run.heardAt = run.changedAt = this.now();
    }
  }
  // As the user: words in the message box that Vormir didn't write are the user typing there: they are taking over.
  _drafting(run, chat) { const d = tidy(chat.draft); return !!d && !run.mine.some((x) => shows(d, x.text) || shows(x.text, d)); }
  _wantsEnd(run) { const last = run.waiting[run.waiting.length - 1]; return !!last && (run.contact ? THEY_END : ENDS).test(tidy(last.text)); }

  /** The user is busy at the PC and an answer waits. A while later: "send" (try again), "sent" (the user pressed Enter on
      it themselves), "drop" (stop was written: the next look says goodbye) or "over". It is never tried again before the
      chat could be read, since it may have gone meanwhile. */
  async _theirTurn(run, until, mine) {
    for (;;) {
      await this.pause(this.every);
      if (this.run !== run || this.now() > until) return "over";
      const chat = this.free() ? await this.read({ peek: true }).catch(() => null) : null;
      if (this.run !== run) return "over";
      if (!chat || !chat.open || !this._right(run, chat)) continue;
      mine.at = this.now();                            // it is still Vormir's, however long it waits
      this._take(run, chat.messages);
      if (run.asMe && this._drafting(run, chat)) run.userTook = true;
      if (run.userStop) this.stop("You wrote stop in the chat."); else if (run.userTook) this.stop(TOOK(run));
      if (this.run !== run) return "over";
      if (!run.mine.includes(mine)) return "sent";
      if (run.lost) continue;                          // scrolled or loading: nobody can say what is new
      return !run.asMe && this._wantsEnd(run) ? "drop" : "send";
    }
  }

  // While Helios works on an answer, "stop" still counts.
  _listen(run) {
    const t = setTimeout(async () => {
      const on = () => this.run === run && run.listening;
      try {
        const chat = on() && await this.read({ peek: true });
        if (on() && chat.open && this._right(run, chat)) { this._take(run, chat.messages); if (run.asMe && this._drafting(run, chat)) run.userTook = true; }
      } catch (err) { /* the next look may work */ }
      if (!on()) return;
      if (run.userTook) { this.stop(TOOK(run)); this.cut(); return; }
      if (run.asMe || !this._wantsEnd(run)) { this._listen(run); return; }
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
    // As the user: asked whether it is an AI, it says so, and stops. A goodbye is answered in their way, then it ends.
    if (run.asMe && words && asksAi(words, run.contact.owner)) { await this._honest(run); return; }
    // Even a goodbye says who it is, when they hadn't been told yet.
    if (bye && !run.asMe) { await this._say(run, run.unintroduced ? `${introduce(run.contact)} ${goodbye(run.contact)}` : goodbye(run.contact)); if (this.run === run) this.stop(BY_PHONE); return; }
    if (!words && !pictures.length) return;
    run.answers = run.answers.filter((t) => this.now() - t < MANY.ms);
    if (run.answers.length >= MANY.answers) { this.stop("There were too many messages at once, so it stopped, in case something was answering itself."); return; }
    run.thinking = run.listening = true;
    this.change();
    this._listen(run);
    let reply = "";
    // To another person nothing of what went wrong is told: it may be about the user's PC.
    try { reply = plain(await this.think(words, { pictures, ...(run.asMe ? { style: run.style } : {}) })); } catch (err) { reply = run.asMe ? LATER_ME : run.contact ? SORRY_THEM : `Sorry, I couldn't answer that (${tidy(err.message).slice(0, 120)}).`; }
    run.listening = false;
    // As the user: one more look before it goes, so that it never writes after the user took over meanwhile.
    if (run.asMe && this.run === run) {
      try { const chat = await this.read({ peek: true }); if (chat.open && this._right(run, chat)) { this._take(run, chat.messages); if (this._drafting(run, chat)) run.userTook = true; } } catch (err) { if (this.run === run) this.stop("Vormir couldn't look at the chat once more before writing as you, so it stopped and sent nothing."); return; }
      if (run.userTook) { if (this.run === run) this.stop(TOOK(run)); return; }
      if (dodgesAi(words, reply)) { await this._honest(run); return; }
    }
    if (run.byPhone && !run.asMe) await this.send(goodbye(run.contact)).catch(() => {});
    // Waited for them: the first answer says who is answering, and how to end it.
    const answer = run.asMe ? asUser(reply, HOLD_ON) || HOLD_ON : reply || "Sorry, I have no answer to that.";
    if (this.run === run) await this._say(run, run.unintroduced ? `${introduce(run.contact)} ${answer} (Type "bye vormir" whenever you want me to stop.)` : answer);
    if (this.run === run && run.total) run.unintroduced = false;
    if (this.run === run && run.asMe && bye) this.stop(`${nameOf(run.contact.name)} said bye, so it ended.`);
    run.thinking = false;
    this.change();
  }

  /** As the user, asked whether it is an AI: the truth, and the end. */
  async _honest(run) {
    const name = nameOf(run.contact.name), owner = nameOf(run.contact.owner) || "the owner of this number";
    await this._say(run, `Honestly, ${name}, this is an AI assistant replying for ${owner} for now. ${owner} will reply to you soon.`);
    if (this.run === run) this.stop(`${name} asked whether this was an AI, so Vormir told them it is one and stopped.`);
  }
  /** patient: while the user uses the PC (or writes in that box), the answer waits for them instead of ending the chat. */
  async _say(run, text, { patient = true } = {}) {
    // What came while it thought isn't lost: it is answered next.
    const mine = { text, at: this.now() };
    run.mine = [...run.mine, mine];
    try {
      // Once more when it surely didn't go (it failed before Send was pressed): WhatsApp may only have been slow.
      const go = () => this.send(text).catch(async (err) => { if (!err.unsent || err.notDone || this.run !== run) throw err; await this.send(text); });
      for (const until = this.now() + PATIENT_MS; ;) {
        try { await go(); break; } catch (err) {
          if (!err.notDone || !patient || this.run !== run) throw err;
          const next = await this._theirTurn(run, until, mine);
          if (this.run !== run || next === "drop") return;
          if (next === "over") throw err;
          if (next === "sent") break;
        }
      }
      mine.at = this.now();
      run.answers = [...run.answers, this.now()];
      run.total += 1;
    } catch (err) {
      run.mine = run.mine.filter((x) => x !== mine);
      if (this.run === run) this.stop(`The answer couldn't be sent: ${err.why || err.message}`);
    }
  }
}

module.exports = { WhatsAppTalk, NOT_OWN, asksAi, risky, styleOf, newer, shows, bare, plain, wantsTalk, ENDS, THEY_END, opener, introduce, goodbye, nameOf, wordsOf, sameName, namedIn, fullName, sameFull, aName };
