/* How Vormir works on the screen, chosen by the user (Freefall's four modes):

     drive        with the real mouse and keyboard, like a person (the usual one)
     background   inside the apps, through their own buttons and boxes: the user's pointer, keyboard and front window
                  stay theirs, so they can go on working
     dry          shows where it would act and says what it would do, and does nothing
     guide        explains, points and draws, and never acts

   Looking is allowed in all of them. Pure functions: desk-connector.js asks before every step. */
"use strict";

const WAYS = Object.freeze({
  drive: { label: "Drive", says: "Drive mode is on: I use the real mouse and keyboard." },
  background: { label: "Background", says: "Background mode is on: I work inside apps without your mouse, so you can go on working." },
  dry: { label: "Dry run", says: "Dry run is on: I show what I would do, and do nothing." },
  guide: { label: "Guide", says: "Guide mode is on: I explain and point, and never click or type." },
});
// What needs no pointer, no keyboard and no window in front.
const QUIET = new Set(["act", "launch", "clipboard", "system", "media", "files", "office", "docker", "service", "mail"]);
const QUIET_WINDOW = new Set(["minimize", "close"]);

/** Why this step isn't done in this mode, as an Error (planned: what it would have been), or null. */
function heldBack(way, step, text) {
  if (way === "drive" || !Object.hasOwn(WAYS, way)) return null;
  const would = text.charAt(0).toLowerCase() + text.slice(1);
  if (way === "dry") return Object.assign(new Error(`Dry run: I would ${would}.`), { planned: text });
  if (way === "guide") return Object.assign(new Error(`Guide mode never acts, so I didn't ${would}.`), { guide: true });
  if (QUIET.has(step.kind) || (step.kind === "window" && QUIET_WINDOW.has(step.action)) || !step.input) return null;
  return Object.assign(new Error(`Background mode leaves the mouse, the keyboard and the window in front to you, so I didn't ${would}. Use press, fill and check by name with the app named, or ask for "drive mode".`), { quiet: true });
}

/** What Helios is told with a request. */
const NOTES = {
  background: "Background mode is on: the user goes on working. Use desktop_run with press, fill, check and expect, always with app named. Clicking at a point, typing, keys, scrolling and bringing windows forward are refused.",
  dry: "Dry run is on: nothing is done. Plan and send the steps as usual; each one only shows where it would act. Then tell the user, in order, what you would have done.",
  guide: "Guide mode is on: you never act, and every acting tool refuses. Look (desktop_read, desktop_screenshot), explain how to do it, and show each place with desktop_show, with a short label and the step's number.",
};

module.exports = { WAYS, NOTES, heldBack };
