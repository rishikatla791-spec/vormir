/* When the user's words ask for a WhatsApp message to go: now, or at a time they give.

   A time counts only outside the message itself, and only when it is clear: a clock time ("at 9:30 pm", "21:30",
   Telugu "9 ki", "9 gantalaku") or "in 20 minutes" / "2 gantala tarvata", with a day if they give one ("tomorrow",
   "repu", "on Friday"). The message is what follows ":", "that", "saying", or in Telugu what comes before "ani"; if
   the words don't mark it, a time in them may be part of what is said ("tell him I'll come at 5"), so it isn't one to
   send at. The time Helios gives (`at`) has to be the one in the words. All in the PC's own local time. Pure. */
"use strict";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const MIN = 60e3;

const straight = (s) => String(s || "").normalize("NFKC").replace(/[\u2018\u2019\u02BC\u2032]/g, "'").replace(/[\u201C\u201D]/g, "\"");
// Where an English message begins (a colon between digits is a time), and the Telugu one, which ends at "ani".
const MESSAGE_STARTS = /:(?!\d)|(?<!\d):|\bthat\b|\bsaying\b|\bsays\b|"/i;
const TELUGU_ENDS = /\bani\b|అని/i;
const TELUGU_STARTS = /\b(?:whats ?app|lo)\b|వాట్సాప్|వాట్సప్|లో/gi;

/** The user's words without the message in them: what says to whom and when. Lines after the first are answers to a
    question Vormir asked ("at 9"), and count whole. Pure. */
function outside(said) {
  const [first, ...rest] = straight(said).split("\n");
  let head = first;
  const end = first.search(TELUGU_ENDS);
  if (end >= 0) {
    // Telugu: "... whatsapp lo <message> ani pampu": the message is between the last "lo" (or WhatsApp) and "ani".
    let start = -1;
    for (const m of first.slice(0, end).matchAll(TELUGU_STARTS)) start = m.index + m[0].length;
    head = start >= 0 ? `${first.slice(0, start)} ${first.slice(end)}` : first.slice(end);
  } else {
    const cut = first.search(MESSAGE_STARTS);
    if (cut < 0) return { head: "", marked: false, answers: rest.join(" ") };
    head = first.slice(0, cut);
  }
  return { head, marked: true, answers: rest.join(" ") };
}

// A clock time: "9:30 pm", "9 pm", "at 9", "21:30", "9 ki" / "9 gantalaku"; and "in 20 minutes", "2 gantala tarvata".
const CLOCK = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)(?![\p{L}])|\b(\d{1,2}):(\d{2})\b|\b(?:at|by|around)\s+(\d{1,2})(?::(\d{2}))?\b(?!\s*(?:min|hour|day))|\b(\d{1,2})(?::(\d{2}))?\s*(?:ki|ku|gantalaki|gantalaku|గంటలకు|కి|కు)(?![\p{L}])/iu;
const IN = /\b(?:in|after)\s+(an?|\d+)\s*(min|minute|mins|hour|hours|hr|hrs)s?\b|\b(\d+)\s*(nimishala|gantala|నిమిషాల|గంటల)\s*(?:lo|tarvata|taruvata|తర్వాత|లో)/iu;
const NOON = /\bat\s+(noon|midnight)\b/i;
const TOMORROW = /\b(?:tomorrow|tmrw|repu)\b|రేపు/i;
const TODAY = /\b(?:today|tonight|ivala|eeroju|ee roju)\b|ఈరోజు|ఈ రోజు/i;
const WEEKDAY = /\b(?:on|next|this)\s+(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/i;
const EVENING = /\b(?:pm|tonight|evening|night|ratri|raatri|sayantram)\b|రాత్రి|సాయంత్రం/i;

/** What the user's words say about when -> null (send now: nothing clear), or { hour, minute, pm, inMs, day, weekday }.
    Pure. */
function asksLater(said) {
  const { head, answers } = outside(said);
  const words = `${head} ${answers}`;
  const c = CLOCK.exec(words), r = IN.exec(words), n = NOON.exec(words);
  if (!c && !r && !n) return null;
  const when = { day: TOMORROW.test(words) ? "tomorrow" : TODAY.test(words) ? "today" : null, weekday: null };
  const wd = WEEKDAY.exec(words);
  if (wd) when.weekday = WEEKDAYS[wd[1].toLowerCase()];
  if (r) {
    const count = /^an?$/i.test(r[1] || "") ? 1 : Number(r[1] || r[3]);
    const unit = String(r[2] || r[4]).toLowerCase();
    return { ...when, inMs: count * (/^(?:h|gant|గంట)/i.test(unit) ? 60 : 1) * MIN };
  }
  if (n) return { ...when, hour: n[1].toLowerCase() === "noon" ? 12 : 0, minute: 0, exact: true };
  const hour = Number(c[1] || c[4] || c[6] || c[8]), minute = Number(c[2] || c[5] || c[7] || c[9] || 0), half = (c[3] || "").toLowerCase();
  if (hour > 23 || minute > 59) return null;
  const pm = half ? half.startsWith("p") : hour > 12 ? true : EVENING.test(words) ? true : null;
  return { ...when, hour: pm === true && hour < 12 ? hour + 12 : pm === false && hour === 12 ? 0 : hour, minute, exact: half !== "" || hour > 12 || pm !== null };
}

/** Is at (ms) the time the words give? exact: the hour as said; otherwise 9 can be 9 am or 9 pm. Pure. */
function sameAs(when, at, now) {
  if (!when) return false;
  if (when.inMs != null) return Math.abs(at - (now + when.inMs)) <= 1.5 * MIN;
  const t = new Date(at), today = new Date(now);
  const dayOff = Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()) - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 864e5);
  if (when.day === "tomorrow" && dayOff !== 1) return false;
  if (when.day === "today" && dayOff !== 0) return false;
  if (when.weekday != null && t.getDay() !== when.weekday) return false;
  if (t.getMinutes() !== when.minute) return false;
  return when.exact ? t.getHours() === when.hour : t.getHours() % 12 === when.hour % 12;
}

/** "2026-12-23T21:30" (local time), with seconds if given -> ms, or null for anything else: no zone (the user's time
    is the PC's), and no day that doesn't exist. Pure. */
function whenOf(at) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(at || "").trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, sec = "0"] = m;
  const ms = new Date(+y, +mo - 1, +d, +h, +mi, +sec).getTime(), back = new Date(ms);
  if (!Number.isFinite(ms) || back.getMonth() !== +mo - 1 || back.getDate() !== +d || back.getHours() !== +h || back.getMinutes() !== +mi) return null;
  return ms;
}

/** "Wed 23 Dec, 9:30 pm", in the PC's own time. Pure. */
function dayTime(ms) {
  const t = new Date(ms), h = t.getHours();
  return `${DAYS[t.getDay()]} ${t.getDate()} ${MONTHS[t.getMonth()]}, ${h % 12 || 12}:${String(t.getMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

module.exports = { asksLater, sameAs, whenOf, dayTime, outside, straight, MESSAGE_STARTS };
