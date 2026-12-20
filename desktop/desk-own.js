/* Tasks in Vormir's own Windows (desk-second.js): the user gives one and goes on with their own work.

   Helios works there with the same tools as on the user's desktop, but with that session's helpers, so nothing here can
   take the user's mouse, keyboard or front window. Each task has a chat of its own; what the user writes in that chat
   belongs to it. One task at a time, the others wait their turn.

   The page makes the chat and sends the message (static/vormir-own.js); the server says when the reply begins and ends
   (turn, through the connector server of these tools). */
"use strict";

const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { DeskHelper } = require("./desk-helper");
const { DesktopConnector } = require("./desk-connector");
const { QuickTools } = require("./desk-quick");
const { Painter } = require("./desk-paint");
const { Consent } = require("./desk-consent");

const IDLE_MS = 10 * 60000;              // nothing to do and no window open there: it is closed
const CONTROL_MS = 90000;                // how long a step waits while the user has that mouse
const LOOK_MS = 15000;
const BEGIN_MS = 60000;                  // how long the page may take to send a task
const MAX_WAITING = 10;
// About the user's own screen, or the whole PC: volume, brightness, Wi-Fi and what is playing are the same for both.
const NOT_HERE = new Set(["desktop_instant", "desktop_show", "desktop_system", "desktop_media"]);
const ONLY_LOOKS = new Set(["info", "processes"]);

// "in your own windows, make ...", "make ... in your own windows", "in the background: make ..."
const PLACE = "(?:in|on|inside) (?:your|its|vormir'?s|the) (?:own |second |other )?(?:windows|desktop|computer|space)";
const FIRST = new RegExp(`^(?:please )?(?:(?:do|work on|start) (?:this|it) )?(?:${PLACE}|in the background)(?: do)?\\s*[,:-]\\s*(.+)$`, "is");
const OWN_FIRST = /^(?:please )?(?:in|on|inside) (?:your|vormir'?s) own (?:windows|desktop|computer|space) (.+)$/is;
const LAST = /^(.+?),? (?:in|on|inside) (?:your|vormir'?s) own (?:windows|desktop|computer|space)[.! ]*$/is;

/** The task in a request that is meant for Vormir's own Windows, or "". */
function ownTask(text) {
  const s = String(text || "").trim(), m = FIRST.exec(s) || OWN_FIRST.exec(s) || LAST.exec(s);
  return m ? m[1].trim() : "";
}

/* --- programs there ---------------------------------------------------------- */
const BROWSERS = [
  { name: "Google Chrome", said: /^(?:google )?chrome$/i, at: ["Google/Chrome/Application/chrome.exe"] },
  { name: "Microsoft Edge", said: /^(?:microsoft )?edge$/i, at: ["Microsoft/Edge/Application/msedge.exe"] },
  { name: "Brave", said: /^brave(?: browser)?$/i, at: ["BraveSoftware/Brave-Browser/Application/brave.exe"] },
];
const ROOTS = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].filter(Boolean);
const found = (b) => ROOTS.flatMap((r) => b.at.map((a) => path.join(r, a))).find((f) => fs.existsSync(f)) || null;

/** A browser can't use the user's own profile while it is open on their desktop, so it has one of its own here. */
class OwnBrowser {
  constructor({ dir, open }) { this.dir = dir; this.open = open; }
  /** The browser meant by a name ("chrome", "browser"), as { name, file }, or null. */
  find(said = "") {
    const any = /^(?:(?:web|internet|my|the|default) ?)*browser$/i.test(said.trim()) || !said;
    for (const b of BROWSERS) if (any || b.said.test(said.trim())) { const file = found(b); if (file) return { name: b.name, file }; }
    return null;
  }
  async show(browser, url = "") {
    const profile = path.join(this.dir(), `browser-${path.basename(browser.file, ".exe")}`);
    await this.open(browser.file, [`--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--force-renderer-accessibility", ...(url ? [url] : ["--new-window"])]);
  }
}
class OwnHelper extends DeskHelper {
  constructor(second, browser) { super({ spawn: (...a) => second.spawn(...a) }); this.browser = browser; }
  async call(op, args = {}, ms) {
    const b = op === "launch" ? this.browser.find(String(args.name || "")) : null;
    if (!b) return super.call(op, args, ms);
    await this.browser.show(b);
    return { opened: b.name };
  }
}

/** The helper for the PC itself, for looking only: a task here must not turn down the user's sound, nor end their helper. */
const lookOnly = (system) => ({ start: async () => {}, kill() {}, call: async (op, args, ms) => {
  if (!system || !ONLY_LOOKS.has(op)) throw new Error("That would change the user's own PC while they work on it, so it isn't done from Vormir's own Windows.");
  return system.call(op, args, ms);
} });

// Nothing is drawn over the user's screen for what happens there.
const NO_LAYERS = Object.freeze({ show() {}, hide() {}, state() {}, effect() {}, clearPath() {}, cancelAsk() {}, ask: async () => false, handles: () => new Set() });

/** Run a program there and answer what it wrote, like desk-paint.js's own does here. */
const runThere = (second) => (file, args, timeout) => new Promise((resolve, reject) => {
  const proc = second.spawn(file, args, { env: { ...process.env, PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1" } });
  const timer = setTimeout(() => proc.kill(), timeout);
  let out = "", why = "";
  proc.stdout.setEncoding("utf8").on("data", (d) => { out += d; });
  proc.stderr.setEncoding("utf8").on("data", (d) => { why += d; });
  proc.on("error", (err) => { clearTimeout(timer); reject(err); });
  proc.on("close", (code) => { clearTimeout(timer); if (code === 0) resolve(out.trim()); else reject(new Error(why.trim().split("\n").pop() || "It ended without a word.")); });
});

class OwnDesk extends EventEmitter {
  /** second: the SecondDesktop. rules(): the user's rules for apps. system, files, service: shared with the user's
      desktop (they touch no window). begin(task): has the page make the chat and send it; halt(queryId): has it stopped.
      notify({ title, body, chatId }). */
  constructor({ second, rules, system, files, service, dataDir, begin, halt, notify, now = () => Date.now(), idleMs = IDLE_MS, beginMs = BEGIN_MS }) {
    super();
    const dir = () => { const d = path.join(dataDir(), "own"); fs.mkdirSync(d, { recursive: true }); return d; };
    Object.assign(this, { second, rules, begin, halt, notify, now, idleMs, beginMs, dir });
    Object.assign(this, { waiting: [], doing: null, last: null, next: 1, control: false, idle: null, sending: null, turnAbort: new AbortController(), consents: new Map(), needsYes: false, opening: null });

    const pc = lookOnly(system);
    this.browser = new OwnBrowser({ dir, open: (file, args) => second.open(file, args) });
    this.helper = new OwnHelper(second, this.browser);
    const office = new DeskHelper({ script: path.join(__dirname, "desk-office.ps1"), spawn: (...a) => second.spawn(...a) });
    const painter = new Painter({ start: (...a) => second.spawn(...a), look: runThere(second) });
    this.desktop = new DesktopConnector({ helper: this.helper, system: pc, office, painter, hud: NO_LAYERS, dataDir: dir, send: () => this._emit(), selfPids: () => new Set(), alone: true });
    this.office = office;
    this.quick = new QuickTools({ desktop: this.desktop, system: pc, office, service, files,
      open: async (p) => { await second.open(p); return ""; },
      openLink: async (url) => { const b = /^https?:/i.test(url) && this.browser.find(); if (b) await this.browser.show(b, url); else await second.open(url); } });
    this.desktop.quick = this.quick;
    this._consent(new Consent());
    second.on("state", (s) => this._second(s));
    second.on("control", (on) => { this.control = on; this._emit(); });
  }

  /** What connectors.js needs to answer a tool call here. */
  get place() { return { own: true, desktop: this.desktop, quick: this.quick, consent: this.consent, signal: this.turnAbort.signal, hidden: NOT_HERE }; }
  _consent(c) { this.consent = this.desktop.consent = c; }

  state() {
    const { phase, shown, why } = this.second.state(), brief = (t) => ({ id: t.id, text: t.text.slice(0, 200), chatId: t.chatId || null });
    return { phase, shown, why, control: this.control, needsYes: this.needsYes, doing: this.doing && { ...brief(this.doing), step: this.desktop.snapshot().acting || "" }, waiting: this.waiting.map(brief), last: this.last };
  }
  _emit() { this.emit("state", this.state()); }

  _second({ phase }) {
    const ready = phase === "ready";
    if (ready && !this.desktop.enabled) { this.desktop.rules = this.rules(); this.desktop.setEnabled(true); }
    if (phase === "off") {
      this.control = false;
      clearTimeout(this.idle);
      if (this.desktop.enabled) this.desktop.setEnabled(false);
      if (this.doing && !this.opening) this._over(false, this.second.why || "Vormir's own Windows was closed.");
    }
    this._emit();
  }

  /* --- giving it work --------------------------------------------------------- */
  /** A new task, in the user's words. It begins as soon as the ones before it are over. */
  task(text, { overheard = false } = {}) {
    const said = String(text || "").trim();
    if (!said) throw new Error("Say what to do.");
    if (this.waiting.length >= MAX_WAITING) throw new Error(`${MAX_WAITING} tasks are waiting already.`);
    const t = { id: this.next++, text: said.slice(0, 8000), overheard, chatId: null, queryId: null };
    this.waiting = [...this.waiting, t];
    this._emit();
    this._go();
    return { id: t.id, before: this.waiting.length - 1 + (this.doing ? 1 : 0) };
  }
  /** Take a task that hasn't begun off the list. */
  drop(id) { this.waiting = this.waiting.filter((t) => t.id !== id); this._emit(); }

  async _go() {
    if (this.doing || this.opening || !this.waiting.length) return;
    const t = this.waiting[0];
    try { await this.open(); } catch (err) {
      // Windows hasn't been asked yet: the task waits for the user's Yes. Anything else ends it.
      if (err.notAllowed) return;
      if (this.waiting.includes(t)) { this.waiting = this.waiting.filter((x) => x !== t); this._done(t, false, err.message); }
      this._go();
      return;
    }
    if (this.doing || this.waiting[0] !== t) { if (!this.doing) this._go(); return; }
    this.waiting = this.waiting.slice(1);
    this.doing = t;
    this._consent(new Consent());
    this.consent.said(t.text, { overheard: t.overheard });
    this._emit();
    clearTimeout(this.sending);
    this.sending = setTimeout(() => { if (this.doing && this.doing.id === t.id && this.doing.chatId === null) this._over(false, "Vormir's page didn't take the task. Open Vormir and give it again."); }, this.beginMs);
    if (this.sending.unref) this.sending.unref();
    this.begin({ id: t.id, text: t.text });
  }

  /** Open it, unless it is open. */
  async open() {
    clearTimeout(this.idle);
    this.needsYes = false;
    this.opening = this.second.start();
    try { await this.opening; } catch (err) { this.needsYes = !!err.notAllowed; throw err; } finally { this.opening = null; this._emit(); }
  }
  /** The user pressed Allow: Windows shows its own box. Then what was waiting begins. */
  async allow() { await this.second.allow(); this.needsYes = false; if (this.waiting.length) this._go(); else await this.open(); }

  /** The page sent the message of a task (id), or the user wrote again in its chat (no id). */
  began({ id = null, chatId, queryId }) {
    if (!this.doing || (id !== null ? this.doing.id !== id : this.doing.chatId !== chatId)) { if (queryId) this.halt(queryId); return; }
    this.doing = { ...this.doing, chatId, queryId };
    this.consents.set(chatId, this.consent);
    this._emit();
  }
  /** The page couldn't send it. */
  refused(id, why) { if (this.doing && this.doing.id === id) this._over(false, why); }

  /** The user writes in the chat of a task: more of it while it works, or the next thing after it. */
  async message(chatId, text) {
    if (this.doing) {
      if (this.doing.chatId !== chatId) throw new Error("Vormir's Windows is busy with another task. Wait until it is done.");
      this.consent.said(text);
      return null;
    }
    const t = this.doing = { id: this.next++, text: String(text), chatId, queryId: null };
    try { await this.open(); } catch (err) { this.doing = null; this._emit(); throw err; }
    this._consent(this.consents.get(chatId) || new Consent());
    this.consents.set(chatId, this.consent);
    this.consent.said(text);
    this.doing = t;
    this._emit();
    return t.id;
  }

  /** The server: the reply queryId in a task's chat began ("thinking") or ended ("done", "failed", "idle"). */
  turn(chatId, queryId, phase, text = "") {
    if (!this.doing) return;
    if (phase === "thinking" && [null, chatId].includes(this.doing.chatId)) { this.doing = { ...this.doing, chatId, queryId: this.doing.queryId || queryId }; this.consents.set(chatId, this.consent); this.desktop.asked(); this._emit(); return; }
    // Only the end of this task's own reply: one that was stopped may still be reporting.
    if (this.doing.chatId !== chatId || this.doing.queryId !== queryId || phase === "thinking") return;
    this._over(phase === "done", text || (phase === "idle" ? "It was stopped." : ""));
  }
  /** Only the Helios of the task under way may use the tools here, not one that was stopped but hasn't noticed. */
  mayUse(chatId) { return !!this.doing && this.doing.chatId === chatId; }
  /** Vormir's server went away while it worked. */
  lost() { if (this.doing) this._over(false, "Vormir's server restarted while it worked. Ask again."); }

  _over(ok, text) {
    const t = this.doing;
    if (!t) return;
    clearTimeout(this.sending);
    this.doing = null;
    this.turnAbort.abort();
    this.turnAbort = new AbortController();
    this.consent.end();
    if (this.desktop.enabled) this.desktop.turn(ok ? "done" : "failed", text);
    this._done(t, ok, text);
    this._go();
    this._wait();
  }
  _done(t, ok, text) {
    this.last = { id: t.id, text: t.text.slice(0, 200), chatId: t.chatId || null, ok, said: String(text || "").slice(0, 400), at: this.now() };
    this.notify({ title: ok ? "Vormir finished a task" : "Vormir couldn't finish a task", body: `${this.last.text}\n${this.last.said}`.trim(), chatId: this.last.chatId });
    this._emit();
  }

  /* --- while it works ------------------------------------------------------------ */
  watch() { this.second.watch(); }
  hide() { this.second.hide(); }
  /** Stop the task under way. What is open there stays open. */
  stop() {
    const t = this.doing;
    if (!t) return;
    this.desktop.halt();
    this.turnAbort.abort();
    this.turnAbort = new AbortController();
    if (t.queryId) this.halt(t.queryId);
    this._over(false, "You stopped it.");
  }
  /** While the user has the mouse there, Helios's steps wait. */
  async free() {
    for (const until = this.now() + CONTROL_MS; this.control;) {
      if (this.now() > until) throw new Error("The user has taken the mouse in Vormir's Windows. Stop here, say what is left, and that they can press Give it back and write \"go on\".");
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  // With nothing to do and no window open in it, it only costs memory.
  _wait() {
    clearTimeout(this.idle);
    this.idle = setTimeout(async () => {
      if (this.doing || this.waiting.length || this.second.phase !== "ready") return;
      const open = await this.helper.call("windows", {}, LOOK_MS).catch(() => null);
      if (open && !open.length && !this.doing && !this.waiting.length) this.close(); else this._wait();
    }, this.idleMs);
    if (this.idle.unref) this.idle.unref();
  }
  /** Sign out there. What isn't saved in it is lost, so only the user, or an empty desktop, closes it. */
  async close() {
    const left = this.waiting;
    this.waiting = [];
    if (this.doing) this.stop();
    for (const t of left) this._done(t, false, "Vormir's own Windows was closed before it began.");
    await this.second.end();
    this._emit();
  }
  /** Vormir is quitting. */
  leave() { clearTimeout(this.idle); this.second.leave(); }
}

module.exports = { OwnDesk, OwnBrowser, ownTask };
