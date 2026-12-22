/* Phone numbers in what the user wrote, for WhatsApp: a chat opens by a number only when it is one of these. */
"use strict";

const LOCAL_DIGITS = 10, INDIA = "91";
const digits = (s) => String(s || "").replace(/\D/g, "");
/** With its country code: a ten-digit number is an Indian one. */
const withCountry = (s) => { const n = digits(s); return n.length === LOCAL_DIGITS ? `${INDIA}${n}` : n; };
// The numbers in what the user wrote, each whole: "+1 98765 43210" is not "98765 43210".
const PHONES = /\+?\d[\d\s().-]{6,}\d/g;
const numbersIn = (said) => (String(said).match(PHONES) || []).map(withCountry);

/** Open the chat of a number the user wrote, and say whose it is: { name, full }. WhatsApp's link either opens it
    (ready), or leaves the chat that was open (same): that is the number's own only if its whole name is the one the
    user gave, since it may be anyone's. Anything else is refused. what: "sent" or "read", for the message. */
async function openNumber(wa, number, asked, what = "sent") {
  const { nameOf, bare, sameName, fullName, sameFull } = require("./desk-whatsapp");
  const opened = await wa.quick.whatsapp({ phone: number });
  const chat = await wa.chat({ reopen: false });
  const name = nameOf(chat.to);
  const ready = !!(opened && opened.ready), stayed = !ready && !!(opened && opened.same) && sameFull(asked, chat.to);
  if (!chat.open || chat.own || !bare(name) || !(ready || stayed)) throw new Error(`The chat with +${number} didn't open: the number may not be on WhatsApp. Nothing was ${what}.`);
  if (!sameName(asked, name)) throw Object.assign(new Error(`WhatsApp shows +${number} as ${name}, not ${asked}. Nothing was ${what}: ask the user whether ${name} is the one they meant.`), { ask: true });
  return { name, full: fullName(chat.to) };
}

module.exports = { digits, withCountry, numbersIn, openNumber };
