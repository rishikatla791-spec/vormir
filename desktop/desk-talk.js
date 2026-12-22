/* What the requests of desk-phrases-talk.js do; `this` is the Instant, like in desk-instant-more.js. */
"use strict";

const { WAYS } = require("./desk-ways");

const AGAIN_MS = 15000;                  // "again" means what was just scrolled
const SOON = 1200, OPENED = 4000;
const seconds = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

const TALK = {
  async way({ way }) { return way ? this.desktop.setWay(way) : `${WAYS[this.desktop.way].label} mode. ${WAYS[this.desktop.way].says}`; },
  async only({ app, name }) {
    this.desktop.setOnly(app ? { app, name } : null);
    return app ? `From now on I only see and use ${name}. Say "use all apps" to end that.` : "I can use every app again.";
  },
  // Counted when the user's own words switch it off: a conversation it held back may then begin (main.js resumed).
  async only_me({ on }) { const r = await this.onlyMe.set(on); if (!on) this.onlyMe.offs = (this.onlyMe.offs || 0) + 1; return r; },
  async again({ less }, { before }) {
    const last = this.scrolled;
    if (before || !last || Date.now() - last.at > AGAIN_MS) throw new Error("There is nothing recent to do again.");
    return this.DO.scroll.call(this, { direction: last.direction, amount: less ? Math.max(1, Math.round(last.amount / 2)) : last.amount }, {});
  },
  async click_here({ button, clicks }) {
    await this.desktop.clickHere({ button, clicks });
    return `${clicks === 2 ? "Double-clicked" : button === "right" ? "Right-clicked" : "Clicked"} there.`;
  },
  async show({ name, shape, app }, { before }) {
    if (!app) await this._ready(before);
    const r = await this.desktop.byName.show({ name, shape, app, wait: before ? OPENED : SOON });
    return `"${r.shown}" is marked on the screen, in ${r.app}.`;
  },
  async unmark() { this.desktop.hud.effect({ type: "clear" }); return "Cleared."; },
  async watch({ do: _, ...what }) { return this.watches.add(what); },
  async watches({ clear }) {
    if (clear) { const n = this.watches.clear(); return n ? `Stopped watching ${n} thing${n === 1 ? "" : "s"}.` : "I wasn't watching anything."; }
    const all = this.watches.list();
    return all.length ? all.map((l) => `I'll tell you when ${l}.`).join("\n") : "I'm not watching anything.";
  },
  async app_note({ app, text }) { const r = this.appNotes.add(app, text); return `Noted for ${r.app}: ${text}`; },
  async app_notes({ app, clear }) {
    if (clear) { const n = this.appNotes.forget(app); return n ? `Forgot ${n} note${n === 1 ? "" : "s"} for ${app}.` : `There are no notes for ${app}.`; }
    const all = app ? this.appNotes.of(app) : this.appNotes.all();
    return all.length ? all.map((a) => `${a.app}: ${a.notes.join("; ")}`).join("\n") : app ? `There are no notes for ${app}.` : "There are no app notes.";
  },
  async how_fast() {
    const t = this.times.last();
    return t ? `\u201c${t.text}\u201d: ${t.heard ? `understanding your voice took ${seconds(t.heard)}, ` : ""}${t.by === "Helios" ? "Helios" : "doing it"} took ${seconds(t.ms)}.` : "Nothing has been asked yet.";
  },
  async checkup() { return this.checkup(); },
};

/** The last requests and how long each took. */
class Times {
  constructor(keep = 20) { this.keep = keep; this.all = []; }
  add(t) { this.all = [...this.all.slice(-(this.keep - 1)), { at: Date.now(), ...t, text: String(t.text).slice(0, 80) }]; }
  last() { return this.all[this.all.length - 1] || null; }
  list() { return [...this.all].reverse(); }
}

module.exports = { TALK, Times, seconds };
