/* Calendar events: the right moment, saved once, and only called done when it was seen. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parse } = require("../desk-phrases");
const { link, offset, problem } = require("../desk-calendar");
const { pc } = require("./pretend-pc");

const NIGHT = new Date(2026, 11, 20, 1, 45), ctx = { region: "IN", front: true, now: NIGHT, apps: [], windows: [] };
const read = (said, now = NIGHT) => parse(said, { ...ctx, now });
const at = (day, h, m = 0) => new Date(2026, 11, day, h, m).getTime();

test("an event asked for the way people say it", () => {
  const right = {
    "in calender add sleep at 2:00 now itself time": ["sleep", at(20, 2)],
    "in calendar add sleep at 2:01 now itself": ["sleep", at(20, 2, 1)],
    "add sleep to my calendar at 2:01": ["sleep", at(20, 2, 1)],
    "add gym to calendar tomorrow at 6 am": ["gym", at(21, 6)],
    "put dentist on my google calendar at 5 pm today": ["dentist", at(20, 17)],
    "in my calendar add call with sam at 5 pm": ["call with sam", at(20, 17)],
    "schedule a meeting with sam tomorrow at 5 pm": ["Meeting with sam", at(21, 17)],
    "add an event called standup to my calendar at 9 am": ["standup", at(20, 9)],
  };
  for (const [said, [text, when]] of Object.entries(right)) {
    const steps = read(said);
    assert.ok(steps, said);
    assert.deepEqual([steps.length, steps[0].do, steps[0].text, steps[0].at, steps[0].unsure], [1, "event", text, when, undefined], said);
  }
});

test("a time that could be morning or evening isn't taken as sure", () => {
  assert.equal(read("add call mom to my calendar at 5")[0].unsure, true);
  assert.equal(read("add sleep to my calendar at 2")[0].unsure, undefined);              // 15 minutes away
  assert.equal(read("add lunch to my calendar at 13:00")[0].unsure, undefined);
  assert.equal(read("add lunch to my calendar in 5 hours")[0].unsure, undefined);
});

test("what isn't whole or isn't clear goes to Helios", () => {
  for (const said of ["add sleep to my calendar", "add gym to my calendar on monday at 6 am", "add gym to my calendar every day at 6 am", "add gym to my calendar tonight at 8", "add lunch to my calendar at 1 am today",
    "add it to my calendar at 5 pm", "in calendar add gym at 6 am and run at 7 am", "add gym to my outlook calendar at 6 am", "remove gym from my calendar at 6 am", "in calendar add at 5 pm",
    "set volume to 50 in calendar at 3 pm", "add open gmail to calendar at 3 pm", "add a column to the calendar at 5 pm", "put reminders on the calendar at 5 pm", "add a month view to the calendar at 5 pm"]) assert.equal(read(said), null, said);
});

test("the link says whose clock it is", () => {
  const url = new URL(link({ text: "R&D, 50%", at: at(20, 2, 1), zone: "Asia/Kolkata" })), q = url.searchParams;
  assert.deepEqual([q.get("text"), q.get("dates"), q.get("ctz")], ["R&D, 50%", "20261220T020100/20261220T030100", "Asia/Kolkata"]);
  assert.equal(offset(at(20, 2), "Asia/Kolkata"), "+05:30");
  assert.equal(offset(at(20, 2), "America/New_York"), "-05:00");
  assert.equal(offset(at(20, 2), "UTC"), "+00:00");
});

const IN = "(GMT+05:30) India Standard Time - Kolkata";
const form = ({ name = "sleep", day = "Dec 20, 2026", time = "2:01am", zone = IN, save = {} } = {}) => [
  { id: 1, role: "edit", name: "Title", value: name }, { id: 2, role: "edit", name: "Start date", value: day }, { id: 3, role: "combobox", name: "Start time", value: time },
  ...(zone ? [{ id: 4, role: "text", name: zone }] : []), { id: 5, role: "button", name: "Save", ...save }].map((e, i) => ({ bounds: [10, i * 30, 80, 20], ...e }));

test("the form is checked: title, day, time and zone", () => {
  const want = { text: "sleep", at: at(20, 2, 1), zone: "Asia/Kolkata" };
  assert.equal(problem(form(), want), null);
  assert.equal(problem(form({ zone: null }), want), null);                                // the calendar's own zone is this one
  assert.equal(problem(form({ day: "20/12/2026", time: "02:01" }), want), null);
  assert.match(problem(form({ zone: "(GMT+00:00) Coordinated Universal Time" }), want), /time zone/);
  assert.match(problem(form({ time: "2:01pm" }), want), /time/);
  assert.match(problem(form({ day: "Dec 19, 2026" }), want), /day/);
  assert.match(problem(form({ name: "nap" }), want), /title/);
  const june = { ...want, at: new Date(2026, 5, 5, 2, 1).getTime() }, sixth = { ...want, at: new Date(2026, 5, 6, 2, 1).getTime() };
  assert.match(problem(form({ day: "5/6/2026" }), sixth), /day/);                        // 5 June or 6 May
  assert.match(problem(form({ day: "Jul 5, 2026" }), june), /day/);
  for (const day of ["Jun 5, 2026", "5 June 2026", "2026-06-05"]) assert.equal(problem(form({ day }), june), null, day);
  assert.match(problem([...form(), { id: 20, role: "listitem", name: "(GMT-11:00) Niue Time" }], want), /time zone/);   // its list is open
  assert.equal(problem(form({ time: "12:30am" }), { ...want, at: at(20, 0, 30) }), null);
  assert.equal(problem(form({ time: "5pm" }), { ...want, at: at(20, 17) }), null);
});

/** A pretend Chrome with the form in it. saved: what the page says after Save is pressed. */
const FORM = { handle: 7, app: "chrome.exe", appName: "Google Chrome", title: "Google Calendar - Event details - Google Chrome" };
function chrome({ elements = form(), saved = "Event saved", fails, before = { ...FORM, title: "New Tab - Google Chrome" } } = {}) {
  let pressed = 0;
  const p = pc({ windows: [before], on: {
    ui_read: (a, s) => ({ window: s.front, elements: pressed && saved ? [{ id: 9, role: "text", name: saved, bounds: [0, 0, 9, 9] }] : elements, total: 1 }),
    ui_act: (a, s) => {
      pressed += 1;
      if (saved) { s.front = { ...FORM, title: "Google Calendar - Week of December 20, 2026 - Google Chrome" }; s.windows = [s.front]; }
      if (fails) throw new Error("The helper stopped answering.");
      return {};
    } } });
  Object.assign(p.instant, { now: () => NIGHT, zone: "Asia/Kolkata", calendarWait: { form: 300, saved: 300 } });
  // The link shows its form in the same window, in a new tab.
  const go = p.instant.quick.openLink;
  p.instant.quick.openLink = async (u) => { await go(u); p.state.front = FORM; p.state.windows = [FORM]; };
  return { ...p, pressed: () => pressed };
}
const ask = (p, said = "in calender add sleep at 2:01 now itself time") => p.instant.handle(said);

test("it is saved once, and the answer says the real time and zone", async () => {
  const p = chrome(), r = await ask(p);
  assert.equal(r.handled, true, r.note);
  assert.equal(p.pressed(), 1);
  assert.match(p.log.links[0], /ctz=Asia%2FKolkata/);
  assert.match(r.reply, /^Added "sleep" to Google Calendar: Sunday.*20.*2026.* India Standard Time/);
  assert.match(r.reply, /set to another time zone/);
  assert.doesNotMatch((await ask(chrome({ elements: form({ zone: null }) }))).reply, /another time zone/);
});

test("a wrong zone or time is never saved", async () => {
  for (const wrong of [{ zone: "(GMT+00:00) Coordinated Universal Time" }, { time: "2:01pm" }, { name: "old draft" }]) {
    const p = chrome({ elements: form(wrong) }), r = await ask(p);
    assert.equal(p.pressed(), 0);
    assert.equal(r.handled, false);
    assert.match(r.note, /not saved/);
  }
});

test("morning or evening not said: the form is open, and the user decides", async () => {
  const p = chrome(), r = await ask(p, "add call mom to my calendar at 5");
  assert.equal(r.handled, true);
  assert.equal(p.pressed(), 0);
  assert.match(r.reply, /not saved yet/i);
});

test("after Save was pressed nobody presses it again, and it isn't called done unless it was seen", async () => {
  for (const odd of [{ saved: null }, { fails: true, saved: null }]) {
    const p = chrome(odd), r = await ask(p);
    assert.equal(p.pressed(), 1);
    assert.equal(r.handled, true);
    assert.doesNotMatch(r.reply, /^Added/);
    assert.match(r.reply, /Look in Google Calendar/);
  }
});

test("the same event already open for editing isn't saved as a new one", async () => {
  const p = chrome({ before: FORM }), r = await ask(p);
  assert.deepEqual([r.handled, p.pressed(), p.log.links.length], [true, 0, 0]);
  assert.match(r.reply, /already open/);
});
