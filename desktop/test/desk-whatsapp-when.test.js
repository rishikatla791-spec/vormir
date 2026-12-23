"use strict";
// When the user's words ask for a WhatsApp message to go (desk-whatsapp-when.js): only a clear time outside the
// message is one to send at, and the time Helios gives has to be it.
const test = require("node:test");
const assert = require("node:assert/strict");
const { asksLater, sameAs, whenOf, dayTime } = require("../desk-whatsapp-when");

const NOW = new Date(2026, 11, 23, 18, 0).getTime();
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();

test("a time outside the message is one to send at; in English and Telugu", () => {
  for (const [words, d, h, m] of [
    ["send vishnu a whatsapp message at 9:30 pm: happy birthday", 23, 21, 30],
    ["send vishnu a whatsapp message at 21:30 saying happy birthday", 23, 21, 30],
    ["tomorrow at 7 am send amma a whatsapp message: good morning", 24, 7, 0],
    ["send vishnu a whatsapp message at 9 tonight: hi", 23, 21, 0],
    ["repu udayam 9 ki vishnu ki whatsapp lo good morning ani pampu", 24, 9, 0],
    ["ratri 10 gantalaku vishnu ki whatsapp lo good night ani pampu", 23, 22, 0],
    ["రేపు 9 కి Vishnu కి WhatsApp లో శుభోదయం అని పంపు", 24, 9, 0],
  ]) assert.equal(sameAs(asksLater(words), at(d, h, m), NOW), true, words);
  const soon = asksLater("in 20 minutes send vishnu a whatsapp message: leaving now");
  assert.equal(sameAs(soon, NOW + 20 * 60e3, NOW), true);
  assert.equal(sameAs(asksLater("2 gantala tarvata vishnu ki whatsapp lo vachesa ani pampu"), NOW + 2 * 3600e3, NOW), true);
});

test("no clear time, or one only inside the message, is not a time to send at", () => {
  for (const words of ["send vishnu a good morning message on whatsapp", "whatsapp lo vishnu ki good night ani pampu",
    "tell vishnu on whatsapp I will come tomorrow", "tell vishnu on whatsapp I'll come at 5 pm", "send vishnu a whatsapp message: see you at 9 pm",
    "send vishnu a whatsapp message tomorrow: hi", "vishnu ki whatsapp lo repu 9 ki vastha ani pampu"]) assert.equal(asksLater(words), null, words);
});

test("the time Helios gives has to be the one in the words", () => {
  const w = asksLater("send vishnu a whatsapp message at 9:30 pm: happy birthday");
  assert.equal(sameAs(w, at(23, 9, 30), NOW), false, "9:30 am isn't 9:30 pm");
  assert.equal(sameAs(w, at(24, 21, 30), NOW), true, "no day said: the next 9:30 pm may be tomorrow's");
  assert.equal(sameAs(asksLater("tomorrow at 9 pm send vishnu a whatsapp message: hi"), at(23, 21), NOW), false, "tomorrow isn't today");
  assert.equal(sameAs(asksLater("send vishnu a whatsapp message at 9: hi"), at(23, 21), NOW), true, "9 alone may be either");
  assert.equal(sameAs(asksLater("send vishnu a whatsapp message on friday at 9 am: hi"), at(25, 9), NOW), true);
  assert.equal(sameAs(asksLater("send vishnu a whatsapp message on friday at 9 am: hi"), at(24, 9), NOW), false);
  assert.equal(sameAs(asksLater("in 20 minutes send vishnu a whatsapp message: hi"), NOW + 40 * 60e3, NOW), false);
});

test("an answer to 'when?' on its own line counts", () => {
  assert.equal(sameAs(asksLater("send vishnu a whatsapp message: hi\nat 9 pm"), at(23, 21), NOW), true);
});

test("whenOf: local time only, a real day only", () => {
  assert.equal(whenOf("2026-12-23T21:30"), at(23, 21, 30));
  assert.equal(whenOf("2026-12-23T21:30:15"), new Date(2026, 11, 23, 21, 30, 15).getTime());
  for (const bad of ["2026-12-23T21:30Z", "2026-12-23T21:30:00+05:30", "2027-02-31T09:00", "9:30 pm", ""]) assert.equal(whenOf(bad), null, bad);
  assert.equal(dayTime(at(23, 21, 30)), "Wed 23 Dec, 9:30 pm");
});
