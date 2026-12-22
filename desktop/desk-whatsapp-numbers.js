/* Phone numbers in what the user wrote, for WhatsApp: a chat opens by a number only when it is one of these. */
"use strict";

const LOCAL_DIGITS = 10, INDIA = "91";
const digits = (s) => String(s || "").replace(/\D/g, "");
/** With its country code: a ten-digit number is an Indian one. */
const withCountry = (s) => { const n = digits(s); return n.length === LOCAL_DIGITS ? `${INDIA}${n}` : n; };
// The numbers in what the user wrote, each whole: "+1 98765 43210" is not "98765 43210".
const PHONES = /\+?\d[\d\s().-]{6,}\d/g;
const numbersIn = (said) => (String(said).match(PHONES) || []).map(withCountry);

module.exports = { digits, withCountry, numbersIn };
