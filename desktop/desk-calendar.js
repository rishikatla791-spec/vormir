/* Adding an event to Google Calendar, at the right moment.

   A calendar can be set to another time zone than this PC, and then "2:00" typed into it is another hour. So the
   link names this PC's zone, the form is read back (title, day, time, zone) before Save is pressed, and "Added" is
   only said when Google showed it was saved. Save is pressed once: if it isn't clear what came of it, the user is
   told to look, because pressing again could add it twice. */
"use strict";

const { plain } = require("./desk-match");

const EVENT_MS = 3600000;
const WAITS = { form: 10000, saved: 6000 };
const FORM_TITLE = /^Google Calendar - Event details\b/i;
const ZONE_SHOWN = /\(GMT([+-]\d{2}:\d{2})?\)/;
const SAVED = /\bevent (?:saved|created|added)\b/i;

const two = (n) => String(n).padStart(2, "0");
const here = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const date = (t) => new Date(t).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const zoneName = (t, zone) => new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "long" }).formatToParts(new Date(t)).find((p) => p.type === "timeZoneName").value;

/** How far a zone is from UTC at a moment: "+05:30". */
function offset(t, zone) {
  const said = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "longOffset" }).formatToParts(new Date(t)).find((p) => p.type === "timeZoneName").value;
  return said.replace("GMT", "") || "+00:00";
}

function link({ text, at, zone }) {
  const stamp = (t) => { const d = new Date(t); return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}T${two(d.getHours())}${two(d.getMinutes())}00`; };
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(text)}&dates=${stamp(at)}/${stamp(at + EVENT_MS)}&ctz=${encodeURIComponent(zone)}`;
}

/** "2:01am", "5pm" or "14:30" -> minutes since midnight, or null. */
function minutes(said) {
  const m = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*(?:([ap])\.?m\.?)?\s*$/i.exec(said || "");
  return m ? (m[3] ? (Number(m[1]) % 12) + (/p/i.test(m[3]) ? 12 : 0) : Number(m[1])) * 60 + Number(m[2] || 0) : null;
}

/** Is "Dec 20, 2026", "20 December 2026", "2026-12-20" or "20/12/2026" this day? 5/6/2026 could be two days, so it isn't taken. */
function sameDay(said, d) {
  const numbers = (said.match(/\d+/g) || []).map(Number), [y, m, n] = [d.getFullYear(), d.getMonth() + 1, d.getDate()], is = (...want) => numbers.join() === want.join();
  if (/\p{L}{3}/u.test(said)) return new RegExp(`\\b${d.toLocaleString("en", { month: "short" })}`, "i").test(said) && (is(n, y) || is(y, n));
  return is(y, m, n) || ((n > 12 || n === m) && (is(n, m, y) || is(m, n, y)));
}

/** What the open form has wrong, or null when it is exactly this event. */
function problem(parts, { text, at, zone }) {
  const value = (name) => { const p = parts.find((e) => e.value && plain(e.name) === name); return p ? String(p.value) : ""; };
  const d = new Date(at), title = value("title") || value("add title"), day = value("start date");
  if (title.replace(/\s+/g, " ").trim() !== text.replace(/\s+/g, " ").trim()) return `its title says "${title}"`;
  if (!sameDay(day, d)) return `its day says "${day}"`;
  if (minutes(value("start time")) !== d.getHours() * 60 + d.getMinutes()) return `its time says "${value("start time")}"`;
  // Google names the zone only when it isn't the calendar's own.
  const shown = parts.map((p) => ZONE_SHOWN.exec(p.name || "")).filter(Boolean);
  // Its list may give a zone's offset of today, which summer time can make another one on the day itself.
  const wrong = shown.find((m) => ![offset(at, zone), offset(Date.now(), zone)].includes(m[1] || "+00:00"));
  if (wrong) return `its time zone says "${wrong.input}"`;
  return null;
}

/** The form on screen that is this event, read: { handle, parts }; or { why } there is none. */
async function findForm(self, want) {
  let why = "the form didn't show";
  for (const w of (await self.desktop.windows()).filter((x) => !x.minimized && FORM_TITLE.test(x.title || ""))) {
    const parts = (await self.desktop.read({ window_handle: String(w.handle) })).elements;
    why = problem(parts, want);
    if (!why) return { handle: String(w.handle), parts };
  }
  return { why };
}
async function openForm(self, want, ms) {
  let form;
  await self._until(async () => { form = await findForm(self, want); return form.parts; }, ms);
  return form;
}

/** Was it saved? True only when the form is gone and the page says so. */
async function wasSaved(self, handle, ms) {
  return !!(await self._until(async () => {
    const w = (await self.desktop.windows()).find((x) => String(x.handle) === handle);
    if (!w || FORM_TITLE.test(w.title || "")) return false;
    const { elements } = await self.desktop.read({ window_handle: handle });
    return elements.some((e) => SAVED.test(e.name || ""));
  }, ms));
}

/** One step of Instant: self is the Instant. */
async function event(self, { at, text, unsure }) {
  const zone = self.zone || here(), waits = self.calendarWait || WAITS, want = { text, at, zone };
  const when = `${date(at)}, ${clock(at)} to ${clock(at + EVENT_MS)}, ${zoneName(at, zone)}`;
  // The same event open for editing looks just like a new one: saving that and saying "Added" would be wrong.
  if ((await findForm(self, want)).parts) return `"${text}", ${when}, is already open in Google Calendar, so I didn't add it again. Press Save there if it isn't saved yet.`;
  await self._open(`Start a calendar event: ${text}`, link(want));
  if (unsure) return `"${text}" is open in Google Calendar but not saved yet: I read the time as ${clock(at)}. Press Save there if that's right, or change it first.`;

  const form = await openForm(self, want, waits.form);
  const save = form.parts && form.parts.find((e) => e.role === "button" && plain(e.name) === "save" && !e.disabled);
  // Nothing was saved, so Helios can go on from here.
  if (!save) throw new Error(`The form for "${text}" is open in Google Calendar, not saved: ${form.why || "it has no Save button"}. It should be ${when}. Make the form say that, time zone too, and then press Save once.`);
  try {
    await self.desktop.act({ element_id: save.id, action: "click" });
    if (!(await wasSaved(self, form.handle, waits.saved))) throw new Error("Google didn't show that it was saved.");
  } catch (err) {
    throw Object.assign(new Error(`Save was pressed for "${text}" (${when}), but I couldn't see that it was saved. Look in Google Calendar before adding it again. ${err.message}`), { sent: true });
  }
  const elsewhere = form.parts.some((p) => ZONE_SHOWN.test(p.name || ""));
  return `Added "${text}" to Google Calendar: ${when}.${elsewhere ? " Your calendar is set to another time zone, so it shows a different hour there for the same moment." : ""}`;
}

module.exports = { event, link, offset, problem };
