/* What the user's own words ask for, as far as it can't be taken back: sending, deleting, and to whom.
   Strict: what isn't clearly asked for isn't. desk-consent.js decides with this what Helios may finish. Pure. */
"use strict";

const { plain } = require("./desk-match");

// A verb counts where a request has its verb: at the start, or after "and", "then", "please" ...
const AT = "(?:^|[,.;:!?]\\s*|\\b(?:and|then|please|pls|also|just|now|you|go ahead and|kindly|vormir|helios|(?:want|need|like|have) (?:you )?to)[, ]+)";
const verb = (list, not = "") => new RegExp(`${AT}(?:${list})\\b${not}`, "iu");
const NOUN = "(?!\\s+(?:box|button|folder|app|editor|file|field|from|office|market|price|id|address|settings|code|key|is|was|are|has)\\b)";
const SEND = verb("send|reply|respond|forward|post|tweet|publish|submit|share|dm|invite|whats ?app|text|message|e-?mail|mail", NOUN);
// These send something only when they name someone to tell.
const TELL = verb("tell|ask|inform|let|notify|wish|thank|remind", "\\s+(?!me\\b|us\\b|yourself\\b)[\\p{L}+\\d]");
const EVERYONE = /\b(?:everyone|everybody|all (?:of )?(?:my |the )?(?:contacts|friends|people|groups?)|(?:the|my|our) group)\b/i;
const GOING = "mails?|e-?mails?|messages?|drafts?|files?|folders?|chats?|conversations?|photos?|pictures?|items?|trash|bin|spam|junk|history|cart|apps?|accounts?|events?|reminders?|contacts?|posts?|comments?|downloads?|notes?|meetings?|songs?|duplicates?";
const REMOVE = [verb("delete|erase|discard|uninstall|trash|unsubscribe|get rid of"), verb("clear|empty|remove", `\\s+(?:[\\p{L}\\d.'-]+\\s+){0,4}?(?:${GOING})\\b`)];
const PAY = verb("pay|buy|purchase|order|donate|subscribe|checkout|book|recharge|transfer");
const SENDING = "send|sending|reply|replying|post|posting|submit|submitting|publish|publishing|forward|forwarding|share|sharing|mail|mailing|email|emailing|message|messaging";
const NOT_YET = new RegExp(`\\b(?:don'?t|do not|never|without|before|not|no need to|instead of|rather than|but let me|i(?:'ll| will| want to| can)(?: \\w+)? ?)\\s*(?:\\w+\\s+){0,2}(?:${SENDING})\\b|\\b(?:only|just) (?:a )?draft\\b|\\bas a draft\\b`, "i");
const NOT_DELETE = /\b(?:don'?t|do not|never|without|before|not)\s+(?:\w+\s+){0,2}(?:delete|deleting|erase|erasing|discard|discarding|remove|removing|uninstall|clear|empty)\b/i;
const TAKEN_BACK = /^(?:wait|stop|cancel|no|nope|hold on|not yet|don'?t|leave it)\b/i;
// "How do I send ...": they want to know, not to have it done. "Can you send ..." is a request.
const QUESTION = /^(?:how|what|why|where|when|which|who|whose|is|are|am|was|were|do|does|did|should|explain|show me how|tell me (?:how|what|why|if|when|about))\b/i;
// A clear yes. "Ok" and "right" are also said to mean "I see", so they allow nothing.
const YES = /^(?:(?:ok(?:ay)?|sure)[, ]+)?(?:yes|yeah|yep|yup|go ahead|do it|do that|proceed|confirmed|send it|send that|send now|send|delete it|delete that|post it|submit it|haan|avunu)\b[\s,.!]*(?:(?:please|pls|now|go ahead|do it|send it|delete it|post it|submit it|it is (?:right|correct)|that'?s (?:right|correct)|thanks?|sure)[\s,.!]*)*$/i;
const MANY = /\b(?:all|each|every(?:one|body)?|both|several|multiple|them|these|those|many|contacts|people|messages|mails|emails|replies|two|three|four|five|\d+ (?:messages|mails|emails|people|times))\b/i;
const MANY_GONE = new RegExp(`\\b(?:all|every|each|both|these|those|them|everything)\\b|\\b(?:${GOING.split("|").filter((w) => w.endsWith("s?")).map((w) => w.replace("s?", "s")).join("|")})\\b`, "i");
const PLACES = /\b(?:linkedin|twitter|instagram|facebook|reddit|slack|discord|telegram|whatsapp|gmail|outlook|threads|teams|messenger)\b/gi;

/* --- whom ------------------------------------------------------------------------ */
// Words that stand where a name could, and name nobody.
const NOBODY = new Set(("i me my myself you your he she we they him her them us it its this that these those each all every both everyone everybody anyone someone nobody the a an and or but then if when to of is are am was be "
  + "about saying say said that with on in at for from by as not no yes ok okay hi hello hey hii good happy thanks thank sorry please now today tomorrow tonight morning evening later again back home work "
  + "mail mails email emails message messages text texts chat group friend friends contact contacts people reply phone number box button editor field folder file app page screen link photo photos picture pictures video pdf report document "
  + "thread last first latest newest next previous new old same other story stories channel list post posts comment comments conversation question invite invitation form review feed status timeline "
  + "send tell ask call open close write read delete come go get make do let know add find search play show give take buy pay check remind wish inform notify forward share submit publish meet bring join help see "
  + "whatsapp gmail telegram instagram slack teams outlook discord facebook twitter linkedin spotify youtube google chrome browser desktop vormir helios").split(" "));
const WORD = "[\\p{L}][\\p{L}\\p{M}.'-]*", BEFORE = "((?:(?:the|my|our|a|an|this|that|group|chat|contact|friend|number|named|called)\\s+)*)";
// "tell sam ...", "message my mom ...", and "... to priya". What has a word before it ("email the pdf") may be a thing.
const DIRECT = new RegExp(`\\b(?:tell|message|text|whats ?app|dm|ping|e-?mail|mail|ask|inform|notify|let|wish|thank|remind|invite)\\s+${BEFORE}(${WORD})(?:\\s+(${WORD}))?`, "giu");
const TO = new RegExp(`\\b(?:to|with)\\s+${BEFORE}(${WORD})(?:\\s+(${WORD}))?`, "giu");
const NEXT = new RegExp(`^(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)(${WORD})(?:\\s+(${WORD}))?`, "iu");

/** One name, with its second word when that is written as a name; "" when it names nobody. */
function person(first, second) {
  const one = plain(first), two = second && /^\p{Lu}/u.test(second) ? plain(second) : "";
  return !one || NOBODY.has(one) ? "" : two && !NOBODY.has(two) ? `${one} ${two}` : one;
}
function find(how, text) {
  const out = [];
  how.lastIndex = 0;
  for (let m = how.exec(text); m; m = how.exec(text)) {
    const [whole, before, first, second] = m, name = person(first, second);
    // Where the name ends: the word after it may begin the next "to ...", or be "and".
    const end = (said, word, kept) => (word && !kept ? said.slice(0, said.length - word.length).trimEnd() : said).length;
    let at = m.index + end(whole, second, name.includes(" "));
    how.lastIndex = at;
    if (!name) continue;
    out.push({ thing: !!before, name });
    // "to Sam, Ravi and Priya"
    for (let more = NEXT.exec(text.slice(at)); more; more = NEXT.exec(text.slice(at))) {
      const also = person(more[1], more[2]);
      if (!also) break;
      out.push({ thing: !!before, name: also });
      at += end(more[0], more[2], also.includes(" "));
    }
  }
  return out;
}

/** The people a request names: mail addresses, phone numbers, names. */
function people(text) {
  const s = String(text), mails = s.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || [], rest = s.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, " ");
  const phones = (rest.match(/\+?\d[\d\s()-]{6,}\d/g) || []).map((p) => p.replace(/\D/g, "")).filter((p) => p.length >= 7);
  const to = find(TO, rest), direct = find(DIRECT, rest).filter((n) => !(n.thing && to.length));
  return [...new Set([...mails.map((m) => m.toLowerCase()), ...phones, ...(direct.length ? direct : to).map((n) => n.name)])];
}

/** What these words of the user allow: { send, remove, pay, yes, who, where, many, manyGone }. */
function wishes(text) {
  // What stands in quotes is the message itself, not a request.
  const s = String(text || "").replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'").replace(/"[^"]*"/g, '""').replace(/\s+/g, " ").trim(), asked = !QUESTION.test(s), who = people(s);
  return { send: asked && (SEND.test(s) || (TELL.test(s) && (who.length > 0 || EVERYONE.test(s)))) && !NOT_YET.test(s), remove: asked && REMOVE.some((r) => r.test(s)) && !NOT_DELETE.test(s), pay: asked && PAY.test(s), yes: YES.test(s),
    who, where: [...new Set((s.match(PLACES) || []).map((p) => p.toLowerCase()))], many: MANY.test(s), manyGone: MANY_GONE.test(s) };
}

module.exports = { wishes, people, NOT_YET, NOT_DELETE, TAKEN_BACK };
