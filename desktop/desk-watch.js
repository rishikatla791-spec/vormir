/* "Tell me when the download finishes": looks every few seconds, and tells once.

   kinds: download, online, battery { level, way }, opened / closed { app }, text { app, text, gone }.
   It only looks, with Vormir's own hands idle: never in the middle of a task, whose view of a window it would replace.
   It ends when it has told, after six hours, when the user says "stop watching", or when Desktop goes off. */
"use strict";

const EVERY_MS = 2500;
const LONGEST_MS = 6 * 3600000;
const MAX = 8;
const PART = /\.(?:crdownload|part|partial|opdownload|download)$/i;
const TROUBLE = 20;                      // looks that failed in a row: something is wrong, so say so

const LABEL = {
  download: () => "the download finishes", online: () => "the internet is back", opened: (w) => `${w.app} opens`, closed: (w) => `${w.app} closes`,
  battery: (w) => `the battery is ${w.way === "below" ? "below" : w.way === "above" ? "above" : "at"} ${w.level}%`,
  text: (w) => `${w.app} ${w.gone ? "no longer shows" : "shows"} "${w.text}"`,
};

class Watches {
  /** look: { windows(), shows(app, text), battery() -> percent, online(), downloads() -> [{ name, modified }] };
      busy(): Vormir is doing something; tell(text). every is for tests. */
  constructor({ look, busy = () => false, tell, now = () => Date.now(), every = EVERY_MS }) {
    Object.assign(this, { look, busy, tell, now, every, all: [], timer: null });
  }

  /** Begin, or say at once that it is so already. Answers one sentence. */
  async add(w) {
    if (this.all.length >= MAX) throw new Error(`I'm already watching ${MAX} things. Say "stop watching" first.`);
    const one = { ...w, label: LABEL[w.kind](w), until: this.now() + LONGEST_MS, bad: 0 };
    if (w.kind === "download") {
      const files = await this.look.downloads();
      one.parts = files.filter((f) => PART.test(f.name)).map((f) => f.name);
      one.before = files.filter((f) => !PART.test(f.name)).map((f) => `${f.name}|${f.modified}`);
      if (!one.parts.length) return "Nothing is being downloaded in your Downloads folder now.";
    }
    if (w.kind === "battery" && w.way === "reach") one.way = await this.look.battery() < w.level ? "up" : "down";
    const already = await this._met(one);
    if (already) return already;
    this.all = [...this.all, one];
    this._next();
    return `I'll tell you when ${one.label}. Keep Vormir open.`;
  }

  /** The sentence to say when it has happened, or null. */
  async _met(w) {
    const { look } = this;
    switch (w.kind) {
      case "online": return (await look.online()) ? "The internet is working." : null;
      case "battery": {
        const p = await look.battery();
        if (!Number.isFinite(p)) throw new Error("This PC doesn't say its battery level.");
        return (w.way === "below" ? p < w.level : w.way === "above" ? p > w.level : w.way === "up" ? p >= w.level : p <= w.level) ? `The battery is at ${p}%.` : null;
      }
      case "opened": case "closed": {
        const open = (await look.windows()).some((x) => x.appName === w.app);
        return open === (w.kind === "opened") ? `${w.app} ${w.kind === "opened" ? "is open" : "has closed"}.` : null;
      }
      case "text": {
        const there = await look.shows(w.app, w.text);
        // null: Vormir began something meanwhile, so nobody looked.
        return there !== null && there !== w.gone ? `${w.app} ${w.gone ? "no longer shows" : "shows"} "${w.text}".` : null;
      }
      case "download": {
        const files = await look.downloads();
        if (files.some((f) => w.parts.includes(f.name))) return null;
        const fresh = files.filter((f) => !PART.test(f.name) && !w.before.includes(`${f.name}|${f.modified}`)).sort((a, b) => b.modified - a.modified)[0];
        return fresh ? `Your download is finished: ${fresh.name}.` : "The download stopped, and no finished file is there.";
      }
      default: throw new Error("That can't be watched.");
    }
  }

  _next() {
    clearTimeout(this.timer);
    if (!this.all.length) return;
    this.timer = setTimeout(() => this.check().finally(() => this._next()), this.every);
    if (this.timer.unref) this.timer.unref();              // it never keeps Vormir from closing
  }
  async check() {
    for (const w of [...this.all]) {
      // Reading a window would spoil a task that is reading it too.
      if (w.kind === "text" && this.busy()) continue;
      let said = null;
      try { said = await this._met(w); w.bad = 0; } catch (err) {
        w.bad += 1;
        if (w.bad >= TROUBLE) said = `I had to stop watching for "${w.label}": ${err.message}`;
      }
      if (!this.all.includes(w)) continue;                  // cancelled meanwhile
      if (!said && this.now() > w.until) said = `I stopped watching: six hours went by before ${w.label}.`;
      if (said) { this.all = this.all.filter((x) => x !== w); this.tell(said); }
    }
  }
  list() { return this.all.map((w) => w.label); }
  clear() { const n = this.all.length; this.all = []; clearTimeout(this.timer); return n; }
}

module.exports = { Watches };
