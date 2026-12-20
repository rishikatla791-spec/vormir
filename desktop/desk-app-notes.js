/* Notes for one app: how the user wants things done there ("in Gmail, sign off with Best, Rishi"). Helios gets an
   app's notes only with a request made while that app is in front, or that names it. Kept in app-notes.json. */
"use strict";

const fs = require("node:fs");

const APPS = 10, EACH = 5, LONGEST = 300;
const plain = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const within = (text, name) => ` ${plain(text)} `.includes(` ${plain(name)} `);

class AppNotes {
  constructor({ file }) { this.file = file; this.kept = null; }
  all() {
    if (!this.kept) {
      let raw = null;
      try { raw = JSON.parse(fs.readFileSync(this.file(), "utf8")); } catch (err) { /* none yet */ }
      this.kept = (Array.isArray(raw) ? raw : []).filter((a) => a && typeof a.app === "string" && plain(a.app) && Array.isArray(a.notes)).slice(0, APPS)
        .map((a) => ({ app: a.app.slice(0, 60), notes: a.notes.filter((n) => typeof n === "string" && n.trim()).slice(0, EACH).map((n) => n.slice(0, LONGEST)) })).filter((a) => a.notes.length);
    }
    return this.kept.map((a) => ({ app: a.app, notes: [...a.notes] }));
  }
  _save(next) { fs.writeFileSync(this.file(), JSON.stringify(next, null, 1)); this.kept = next; }

  add(app, text) {
    const name = String(app).replace(/\s+/g, " ").trim().slice(0, 60), note = String(text).replace(/\s+/g, " ").trim(), all = this.all();
    if (!plain(name) || !note) throw new Error("Say which app, and what to remember there.");
    if (note.length > LONGEST) throw new Error(`A note has at most ${LONGEST} letters.`);
    const mine = all.find((a) => plain(a.app) === plain(name));
    if (mine && mine.notes.includes(note)) return mine;
    if (mine && mine.notes.length >= EACH) throw new Error(`${mine.app} already has ${EACH} notes. Forget some first: "forget the notes for ${mine.app}".`);
    if (!mine && all.length >= APPS) throw new Error(`There are already notes for ${APPS} apps. Forget some first.`);
    const now = mine ? { app: mine.app, notes: [...mine.notes, note] } : { app: name, notes: [note] };
    this._save(mine ? all.map((a) => (a === mine ? now : a)) : [...all, now]);
    return now;
  }
  of(app) { return this.all().filter((a) => plain(a.app) === plain(app)); }
  /** Forget an app's notes, or one of them. Answers how many. */
  forget(app, index) {
    const all = this.all(), mine = all.find((a) => plain(a.app) === plain(app));
    if (!mine) return 0;
    const left = Number.isInteger(index) ? mine.notes.filter((n, i) => i !== index) : [];
    this._save(all.map((a) => (a === mine ? { ...a, notes: left } : a)).filter((a) => a.notes.length));
    return mine.notes.length - left.length;
  }
  /** The notes that belong with a request: of the window in front (its app or title), and of apps the request names. */
  forRequest(text, win) { return this.all().filter((a) => (win && (within(win.appName, a.app) || within(win.title, a.app))) || within(text, a.app)); }
}

module.exports = { AppNotes };
