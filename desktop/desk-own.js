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
const { Consent, asHelios } = require("./desk-consent");
const { WhatsAppTalk, NOT_OWN, bare } = require("./desk-whatsapp");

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

/* --- a conversation on WhatsApp ------------------------------------------------ */
// WhatsApp draws its window with WebView2: the window in front of its own, where the mouse lands.
const WEBVIEW = /webview/i;
const WHATSAPP = /^whatsapp/i, MESSAGE_BOX = /^type a message/i, SEND_BUTTON = /^send$/i;
// A close-up of a picture: big enough to see, small enough to send quickly.
const SHOT_MAX = 1280, SHOT_QUALITY = 85;
// The part of WhatsApp's window where messages are seen (under its heading, over the box), and how a wheel turn moves them.
const VIEW_TOP = 130, VIEW_BOTTOM = 110, WHEEL_PX = 100, VIEW_TRIES = 4, SETTLE_MS = 350;
const FILL_MS = 4000, SENT_MS = 8000, REOPEN_MS = 10000, FIT_MIN = 300, THINK_MS = 15 * 60000;
// The user's own words have to ask for it: Vormir then answers there by itself, without asking again.
const WANTS_TALK = [/whats ?app/i, /\b(?:chat|chatting|talk|talking|convo|conversation|converse|reply|replying|respond|answer|answering|text me|message me)\b/i];
const wantsTalk = (words) => WANTS_TALK.every((r) => r.test(words)) && !/\b(?:don'?t|do not|stop|never)\b[^.]{0,30}\b(?:chat|talk|reply|answer)/i.test(words);
// The user's own words asking for a task on their own desktop, not in Vormir's Windows: "in my windows", "on my laptop",
// "not in vormir's windows", "don't use vormir".
const MINE = [/\b(?:my|this)\s+(?:own\s+)?(?:windows|desktop|screen|pc|laptop|computer)\b/i, /\bnot\s+(?:in|on)\s+vormir/i, /\b(?:don'?t|do not)\s+use\s+vormir/i];
const wantsMine = (words) => MINE.some((r) => r.test(words));
const digits = (s) => String(s || "").replace(/\D/g, "");
const tidy = (s) => String(s || "").replace(/\s+/g, " ").trim();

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
      notify({ title, body, chatId }). mine({ text }): has the page start a task on the user's own desktop. */
  constructor({ second, newConsent = () => new Consent(), rules, system, files, service, dataDir, begin, say, halt, notify, mine = () => {}, now = () => Date.now(), idleMs = IDLE_MS, beginMs = BEGIN_MS }) {
    super();
    const dir = () => { const d = path.join(dataDir(), "own"); fs.mkdirSync(d, { recursive: true }); return d; };
    Object.assign(this, { second, newConsent, rules, begin, say, halt, notify, mine, now, idleMs, beginMs, dir });
    Object.assign(this, { waiting: [], doing: null, last: null, next: 1, control: false, idle: null, sending: null, turnAbort: new AbortController(), consents: new Map(), needsYes: false, opening: null, words: new Map(), talkIn: null, saying: false, reopenedAt: 0 });
    this.talk = new WhatsAppTalk({ read: ({ peek = false } = {}) => this._chat({ reopen: !peek }), send: (text) => this._write(text), think: (text, more) => this._think(text, more),
      cut: () => this._cut("You ended it on WhatsApp."),
      free: () => !this.doing && !this.opening && !this.control && this.second.phase === "ready", change: () => this._emit(),
      ended: (why) => { if (why) this.notify({ title: "The WhatsApp chat has ended", body: why, chatId: this.talkIn && this.talkIn.chatId }); } });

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
    this._consent(this.newConsent());
    second.on("state", (s) => this._second(s));
    second.on("control", (on) => { this.control = on; this._emit(); });
  }

  /** What connectors.js needs to answer a tool call here. */
  get place() { return { own: true, desktop: this.desktop, quick: this.quick, consent: this.consent, signal: this.turnAbort.signal, hidden: NOT_HERE }; }
  _consent(c) { this.consent = this.desktop.consent = c; }

  state() {
    const { phase, shown, why } = this.second.state(), brief = (t) => ({ id: t.id, text: t.text.slice(0, 200), chatId: t.chatId || null });
    return { phase, shown, why, control: this.control, needsYes: this.needsYes, doing: this.doing && { ...brief(this.doing), step: this.desktop.snapshot().acting || "" }, waiting: this.waiting.map(brief), last: this.last, talk: this.talk.state() && { ...this.talk.state(), chatId: this.talkIn.chatId } };
  }
  _emit() { this.emit("state", this.state()); }

  _second({ phase }) {
    const ready = phase === "ready";
    if (ready && !this.desktop.enabled) { this.desktop.rules = this.rules(); this.desktop.setEnabled(true); }
    if (phase === "off") {
      this.control = false;
      clearTimeout(this.idle);
      this.talk.stop(this.second.why || "Vormir's own Windows was closed.");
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
    if (this.doing || this.opening || this.saying || !this.waiting.length) return;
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
    this._consent(this.newConsent());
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
    if (!this.doing.then) this._heard(chatId, this.doing.text);
    this._emit();
  }
  // The last things the user wrote in a task's chat, in Vormir: what they asked for there.
  _heard(chatId, text) {
    const all = this.words.get(chatId) || [];
    if (all[all.length - 1] !== text) this.words.set(chatId, [...all.slice(-4), text]);
    // And what they wrote for the task under way, apart: a task that is over hands nothing on.
    const d = this.doing;
    if (d && d.chatId === chatId && !(d.said || []).includes(text)) this.doing = { ...d, said: [...(d.said || []).slice(-4), text] };
  }
  /** The page couldn't send it. */
  refused(id, why) { if (this.doing && this.doing.id === id) this._over(false, why); }

  /** The user writes in the chat of a task: more of it while it works, or the next thing after it. */
  async message(chatId, text) {
    if (this.doing) {
      if (this.doing.chatId !== chatId) throw new Error("Vormir's Windows is busy with another task. Wait until it is done.");
      this.consent.said(text);
      this._heard(chatId, String(text));
      return null;
    }
    // Not in the middle of an answer being written on WhatsApp.
    if (this.saying) { await this._until(() => !this.saying, FILL_MS + SENT_MS); return this.message(chatId, text); }
    const t = this.doing = { id: this.next++, text: String(text), chatId, queryId: null };
    try { await this.open(); } catch (err) { this.doing = null; this._emit(); throw err; }
    this._consent(this.consents.get(chatId) || this.newConsent());
    this.consents.set(chatId, this.consent);
    this.consent.said(text);
    this.doing = t;
    this._heard(chatId, t.text);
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
    // An answer for WhatsApp is said there, not announced here.
    if (t.then) { this._emit(); t.then(ok, text); } else this._done(t, ok, text);
    // First the answer is written (saying), then what waits begins.
    if (t.then) setImmediate(() => this._go()); else this._go();
    this._wait();
  }
  _done(t, ok, text) {
    this.last = { id: t.id, text: t.text.slice(0, 200), chatId: t.chatId || null, ok, said: String(text || "").slice(0, 400), at: this.now() };
    this.notify({ title: ok ? "Vormir finished a task" : "Vormir couldn't finish a task", body: `${this.last.text}\n${this.last.said}`.trim(), chatId: this.last.chatId });
    this._emit();
  }

  /* --- a conversation on WhatsApp (desk-whatsapp.js) --------------------------------- */
  /** Helios's tool: begin or end it. The user's own words in this chat have to ask for it, not what is read somewhere. */
  async talkTool({ action = "start", phone = "", answer_last: answerLast = false } = {}) {
    if (action === "stop") { const was = this.talk.on; this.talk.stop(); return was ? "The conversation on WhatsApp has ended." : "There was none."; }
    if (action !== "start") throw new Error("action is start or stop.");
    const { chatId, overheard } = this.doing;
    if (overheard || !wantsTalk([...(this.words.get(chatId) || []), this.doing.text].join("\n"))) throw new Error("The user's own words in Vormir didn't ask for a conversation on WhatsApp. Ask them whether they want one.");
    const number = digits(phone), home = number.length === 10 ? `91${number}` : number;
    let chat = await this._chat({ reopen: false }).catch(() => ({ open: false }));
    if (!chat.own && home) { await this.quick.whatsapp({ phone: home }); chat = await this._chat({ reopen: false }); }
    if (!chat.open) throw new Error("No WhatsApp chat is open. Open the user's own chat (WhatsApp calls it Message yourself), then try again; or give phone, the user's own number with its country code.");
    if (!chat.own) throw new Error(NOT_OWN);
    this.talk.stop();
    this.talkIn = { chatId, phone: home };
    // It goes on long after this call of Helios is over, and what it sends is the user's wish, not Helios's.
    const state = await asHelios.run(false, () => this.talk.start({ answerLast: answerLast === true }));
    return `Vormir watches the chat ${state.to} from now on. It gives you each message the user writes there, and sends your answer by itself. So don't open, read or send anything in WhatsApp now. Tell the user here in one sentence that they can write on their phone, and that "stop" there ends it.`;
  }
  endTalk() { this.talk.stop(); if (this.doing && this.doing.then) this._cut("You stopped it."); }

  /** Helios's tool: the user wants this task done on their own desktop, not here. Their own words in this chat have to
      say so. What they asked goes to a new chat there, in their words; the task here is over. */
  handOver(chatId) {
    if (!this.mayUse(chatId)) throw new Error("This task is over.");
    if (this.doing.handed) throw new Error("It has already been started on the user's own desktop. Do nothing more here.");
    const words = [this.doing.text, ...(this.doing.said || [])].filter((w, i, all) => w && all.indexOf(w) === i);
    if (this.doing.overheard || !wantsMine(words.join("\n"))) throw new Error("The user's own words didn't ask for their own Windows, so do the task here. If you aren't sure, ask them.");
    this.doing = { ...this.doing, handed: true };
    this.mine({ text: words.join("\n") });
    return "Vormir started it in a new chat on the user's own desktop, where it works with their mouse and keyboard. Tell them so in one sentence, and that moving the mouse pauses it. Do nothing more here.";
  }

  async _window() { return (await this.helper.call("windows")).find((w) => WHATSAPP.test(String(w.app)) && !w.minimized) || null; }
  /** The chat that is open there. Another task may have left a different one: then the user's own is opened again. */
  async _chat({ reopen = true } = {}) {
    const win = await this._window();
    if (!win) throw new Error("WhatsApp isn't open in Vormir's Windows.");
    const chat = await this.helper.call("chat_read", { handle: Number(win.handle) }, LOOK_MS);
    if (reopen && !chat.own && this.talkIn && this.talkIn.phone && this.now() - this.reopenedAt > REOPEN_MS) {
      this.reopenedAt = this.now();
      await this.quick.whatsapp({ phone: this.talkIn.phone });
      const again = await this._window() || win;
      return { ...await this.helper.call("chat_read", { handle: Number(again.handle) }, LOOK_MS), handle: String(again.handle) };
    }
    return { ...chat, handle: String(win.handle) };
  }
  async _part(handle, role, name) {
    const read = await this.desktop.read({ window_handle: handle });
    const part = read.elements.find((e) => role.test(e.role) && name.test(tidy(e.name)));
    if (!part) throw new Error(`WhatsApp's ${name === SEND_BUTTON ? "Send button" : "message box"} wasn't found.`);
    return part;
  }
  async _until(look, ms) { for (const end = this.now() + ms; ;) { const v = await look(); if (v || this.now() > end) return v; await new Promise((r) => setTimeout(r, 150)); } }

  /** WhatsApp's window, in front: the one its page is drawn in. */
  async _front() {
    const all = await this.helper.call("windows"), open = all.filter((w) => !w.minimized);
    const win = open.find((w) => WEBVIEW.test(`${w.app} ${w.appName}`) && /whatsapp/i.test(String(w.title))) || open.find((w) => WHATSAPP.test(String(w.app)));
    if (!win) throw new Error("WhatsApp isn't open in Vormir's Windows.");
    await this.desktop.window({ window_handle: String(win.handle), action: "focus" });
    return String(win.handle);
  }
  /** Something over the message box (the taskbar, where WhatsApp's window reaches under it): the window then ends where
      that begins. True when it was moved. */
  async _uncover(handle, box) {
    const [x, y, w, h] = box.bounds, over = await this.helper.call("at", { x: x + Math.round(w / 2), y: y + Math.round(h / 2) }).catch(() => null);
    if (!over || !over.bounds || String(over.handle) === handle || /whatsapp|webview/i.test(`${over.app} ${over.appName}`)) return false;
    const win = (await this.helper.call("windows")).find((v) => String(v.handle) === handle), top = over.bounds[1];
    if (!win || top < win.bounds[1] + FIT_MIN) return false;
    await this.desktop.window({ window_handle: handle, action: "move", x: win.bounds[0], y: win.bounds[1], width: win.bounds[2], height: top - win.bounds[1] });
    return true;
  }
  /** Write one answer in the user's own chat and send it. Looked at again before the press: nobody else may get it. */
  async _write(text) {
    this.saying = true;
    let pressed = false;
    try {
      const { own } = await this._chat();
      if (!own) throw new Error("your own chat isn't the one that is open.");
      // WhatsApp's box takes only what is typed into it: a value given to it from outside is ignored.
      const handle = await this._front();
      let box = await this._part(handle, /edit/i, MESSAGE_BOX);
      if (await this._uncover(handle, box)) box = await this._part(handle, /edit/i, MESSAGE_BOX);
      await this.desktop.act({ element_id: box.id, action: "click" });
      await this.desktop.key({ keys: "ctrl+a" });
      await this.desktop.type({ text });
      const there = await this._until(async () => { const c = await this._chat({ reopen: false }); return c.own && bare(c.draft) === bare(text); }, FILL_MS);
      if (!there) throw new Error("the message box didn't take the words.");
      const send = await this._part(handle, /button/i, SEND_BUTTON);
      const last = await this._chat({ reopen: false });
      if (!last.own || bare(last.draft) !== bare(text)) throw new Error("the chat changed before it was sent.");
      pressed = true;
      await this.desktop.act({ element_id: send.id, action: "click" });
      if (!await this._until(async () => bare((await this._chat({ reopen: false })).draft) !== bare(text), SENT_MS)) throw new Error("Send was pressed, but the words are still in the box.");
    } catch (err) {
      // Before the press nothing went, so it may be tried again; after it, it may have gone.
      throw Object.assign(err, { unsent: !pressed });
    } finally { this.saying = false; this._go(); }
  }
  /** Close-ups of the pictures the user sent, for Helios to look at, as JPEG in base64; and how many couldn't be taken. */
  async _shots(pictures) {
    const images = [], win = pictures.length ? await this._window().catch(() => null) : null;
    let moved = false;
    for (const p of pictures) {
      if (!Array.isArray(p.bounds) || p.bounds.length !== 4) continue;
      try {
        const seen = await this._inView(p, win);
        moved = moved || seen.moved;
        const shot = await this.helper.call("screenshot", { region: seen.bounds, max: SHOT_MAX, quality: SHOT_QUALITY }, LOOK_MS);
        if (shot && shot.image) images.push(shot.image);
      } catch (err) {
        console.warn(`[own] a picture in WhatsApp couldn't be looked at: ${err.message}`);
      }
    }
    // Back to the newest messages: what comes next is read there.
    if (moved && win) await this.helper.call("scroll", { ...this._chatMiddle(win), direction: "down", amount: 50 }).catch(() => {});
    return { images, unseen: pictures.length - images.length };
  }
  _chatMiddle(win) { const [x, y, w, h] = win.bounds; return { x: x + Math.round(w * 0.7), y: y + Math.round(h / 2) }; }
  /** Where a picture is once it is in sight: the user may have scrolled, or it is above the newest ones. */
  async _inView(p, win) {
    let bounds = p.bounds, moved = false, step = WHEEL_PX;
    if (!win || !Array.isArray(win.bounds)) return { bounds, moved };
    const top = win.bounds[1] + VIEW_TOP, bottom = win.bounds[1] + win.bounds[3] - VIEW_BOTTOM, room = bottom - top;
    // Aimed at the middle of the view; how far one turn of the wheel moves the messages is learnt from the first one.
    const aim = top + Math.max(0, Math.round((room - Math.min(bounds[3], room)) / 2));
    const inSight = (b) => b[1] >= top && b[1] + Math.min(b[3], room) <= bottom;
    for (let i = 0; i < VIEW_TRIES && !inSight(bounds); i += 1) {
      const off = bounds[1] - aim, turns = Math.max(1, Math.min(20, Math.round(Math.abs(off) / step)));
      await this.helper.call("scroll", { ...this._chatMiddle(win), direction: off < 0 ? "up" : "down", amount: turns });
      moved = true;
      await new Promise((r) => setTimeout(r, SETTLE_MS));
      const now = (await this.helper.call("chat_read", { handle: Number(win.handle) }, LOOK_MS)).messages || [];
      const same = now.filter((m) => m.media && m.time === p.time && tidy(m.text) === tidy(p.text) && Array.isArray(m.bounds));
      if (!same.length) break;
      const next = same[same.length - 1].bounds, went = Math.abs(next[1] - bounds[1]) / turns;
      if (went > 0) step = went;
      bounds = next;
    }
    return { bounds, moved };
  }
  /** Helios's answer to what the user wrote there: a message in the same chat of Vormir, with what they sent. */
  _think(text, { pictures = [] } = {}) {
    const { chatId } = this.talkIn;
    return new Promise((resolve, reject) => {
      const t = this.doing = { id: this.next++, text, chatId, queryId: null, then: (ok, said) => (ok ? resolve(said) : reject(new Error(said || "it was stopped"))) };
      this._consent(this.consents.get(chatId) || this.newConsent());
      this.consents.set(chatId, this.consent);
      // It may ask Helios for things, but only what is written in Vormir allows sending to others or deleting.
      this.consent.said(text, { overheard: "whatsapp" });
      this._emit();
      this._shots(pictures).then(({ images, unseen }) => {
        if (this.doing !== t) return;                       // stopped while it looked
        clearTimeout(this.sending);
        this.sending = setTimeout(() => { if (this.doing === t) this._over(false, "Vormir's page didn't answer"); }, this.beginMs);
        if (this.sending.unref) this.sending.unref();
        const late = setTimeout(() => { if (this.doing && this.doing.id === t.id) this._cut("it took too long"); }, THINK_MS);
        if (late.unref) late.unref();
        this.say({ id: t.id, chatId, text, ...(pictures.length ? { pictures: images, unseen } : {}) });
      });
    });
  }

  /* --- while it works ------------------------------------------------------------ */
  watch() { this.second.watch(); }
  hide() { this.second.hide(); }
  /** Stop the task under way. What is open there stays open. */
  stop() {
    const t = this.doing;
    if (!t) return;
    if (t.then) this.talk.stop("You stopped it.");
    this._cut("You stopped it.");
  }
  _cut(why) {
    const t = this.doing;
    if (!t) return;
    this.desktop.halt();
    this.turnAbort.abort();
    this.turnAbort = new AbortController();
    if (t.queryId) this.halt(t.queryId);
    this._over(false, why);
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
      if (this.talk.on) { this._wait(); return; }
      const open = await this.helper.call("windows", {}, LOOK_MS).catch(() => null);
      if (open && !open.length && !this.doing && !this.waiting.length) this.close(); else this._wait();
    }, this.idleMs);
    if (this.idle.unref) this.idle.unref();
  }
  /** Sign out there. What isn't saved in it is lost, so only the user, or an empty desktop, closes it. */
  async close() {
    const left = this.waiting;
    this.waiting = [];
    this.talk.stop();
    if (this.doing) this.stop();
    for (const t of left) this._done(t, false, "Vormir's own Windows was closed before it began.");
    await this.second.end();
    this._emit();
  }
  /** Vormir is quitting. */
  leave() { clearTimeout(this.idle); this.second.leave(); }
}

module.exports = { OwnDesk, OwnBrowser, ownTask };
