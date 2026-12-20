/* Whom Vormir may send messages to: only the user (the usual), or also the people they name.

   With "only me", nothing goes out in a chat or mail app unless it goes to the user themselves, whoever asks: Helios, a
   spoken request or an instant one. desk-consent.js looks before every Send. Only the user changes it: by saying so in
   Vormir, or in the settings. Kept in only-me.json. */
"use strict";

const fs = require("node:fs");

class OnlyMe {
  constructor({ file }) { this.file = file; this.now = null; }
  get on() {
    if (this.now === null) { let raw = null; try { raw = JSON.parse(fs.readFileSync(this.file(), "utf8")); } catch (err) { /* never changed */ } this.now = !(raw && raw.onlyMe === false); }
    return this.now;
  }
  set(on) {
    const next = on !== false;
    fs.writeFileSync(this.file(), JSON.stringify({ onlyMe: next }));
    this.now = next;
    return next ? "From now on I only send messages to you, to nobody else." : "I can send messages to the people you name again. Each time only when you ask for it.";
  }
}

module.exports = { OnlyMe };
