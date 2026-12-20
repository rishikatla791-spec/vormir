/* The user's voice settings, kept in voice.json. Anything that isn't one of the choices becomes the usual one. */
"use strict";

const fs = require("node:fs");
const { models, defaultModel, languages, talkKeys } = require("./desk-voice-files.json");

const SPEAK = Object.freeze(["voice", "always", "off"]);      // answers to what was said aloud, every answer, none
const KEY = /^(?:(?:Control|Alt|Shift|Super)\+){1,3}(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Insert|Home|End|Pause)$/;
const USUAL = Object.freeze({ shortcut: talkKeys[0], model: defaultModel, language: "en", speak: "voice", voice: "", rate: 1, microphone: "", countdown: 3 });
const between = (v, low, high, usual) => (typeof v === "number" && Number.isFinite(v) ? Math.min(high, Math.max(low, v)) : usual);
const text = (v) => (typeof v === "string" ? v.slice(0, 200) : "");

function clean(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  return Object.freeze({
    shortcut: KEY.test(s.shortcut) ? s.shortcut : USUAL.shortcut,
    model: Object.hasOwn(models, String(s.model)) ? s.model : USUAL.model,
    language: languages.includes(s.language) ? s.language : USUAL.language,
    speak: SPEAK.includes(s.speak) ? s.speak : USUAL.speak,
    voice: text(s.voice), microphone: text(s.microphone),
    rate: between(s.rate, 0.5, 2, USUAL.rate), countdown: Math.round(between(s.countdown, 0, 15, USUAL.countdown)),
  });
}

/** "Control+Alt+Space" as people write it, and as the helper watches it. */
const shown = (key) => key.replace("Control", "Ctrl").replace("Super", "Win").split("+").join(" + ");
const watched = (key) => key.replace("Control", "ctrl").replace("Super", "win").toLowerCase();

/** The talk key that can be had: the user's own, or the first free one when another app holds it. "" when none is.
    register(key) answers whether Windows gave it. */
const freeKey = (want, register, spare = talkKeys) => [want, ...spare.filter((k) => k !== want)].find((k) => register(k)) || "";

class VoiceSettings {
  constructor({ file }) { this.file = file; this.now = null; }
  get() {
    if (!this.now) { let raw = null; try { raw = JSON.parse(fs.readFileSync(this.file(), "utf8")); } catch (err) { /* none yet */ } this.now = clean(raw); }
    return this.now;
  }
  set(changes) {
    const next = clean({ ...this.get(), ...(changes && typeof changes === "object" ? changes : {}) });
    fs.writeFileSync(this.file(), JSON.stringify(next, null, 1));
    this.now = next;
    return next;
  }
}

module.exports = { VoiceSettings, clean, shown, watched, freeKey, SPEAK, KEY };
