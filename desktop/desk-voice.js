/* Talking to Vormir: hold the talk key and speak, or tap it (or the bar's microphone) and speak until you are done.

     press ── opening ── listening ── hearing ── onSaid(words)
                             │ a pause: what was said so far is already being read, so a request
                             │ that ends there is ready the moment the key goes up
   Hands-free keeps listening, and takes only what begins with "Vormir" or "Helios", or follows an answer closely.
   Answers can be read aloud with the voices on this PC; talking stops them at once.

   The microphone is in the voice window (voice.js), the words come from desk-speech.js. Nothing here touches either
   directly, so all of it is tested without a microphone. */
"use strict";

const { words } = require("./desk-speech");

const TAP_MS = 350;                      // let go sooner than this: it was a tap, so listen until they stop speaking
const END_MS = 1200;                     // quiet this long ends a request that nobody is holding the key for
const WAIT_MS = 6000;                    // nobody spoke
const MAX_MS = 60000;
const FOLLOW_MS = 8000;                  // hands-free: after an answer, the name isn't needed
const SPOKEN_MAX = 240;
// The name, as the engine writes it when it is said.
const NAME = /^(?:(?:hey|hi|ok|okay|hello)[, ]+)?(?:vor[ -]?m(?:i|e|ee|ie|ea)r|helios|helius|heleos)\b[,.!? ]*/i;
const STOP = /^(?:stop|cancel|stop (?:it|that|now|everything)|cancel (?:it|that)|never ?mind|abort)$/i;
const HUSH = /^(?:quiet|be quiet|shut up|hush|stop (?:talking|speaking))$/i;
const SLEEP = /^(?:stop listening|go to sleep|hands[- ]?free off|turn off hands[- ]?free)$/i;

// "Open ..." and nothing more: they paused, or the rest was lost. What follows belongs to it.
const HALF = /^(?:(?:please|can you|could you) )?(?:open|close|search(?: for)?|look up|find|type|write|send(?: an?)?(?: message| mail)?(?: to)?|message|call|put|move|go to|switch to|launch|show me|remind me(?: to| at| in)?|set(?: the)?(?: volume| brightness| timer| alarm)?(?: to| for)?|turn (?:on|off)|add|create|play (?:the )?song|tell me when|what(?: is|'s)?(?: the)?|how (?:do|to)|where is(?: the)?)$/i;

const bare = (s) => s.replace(/^[\s.,!?]+|[\s.,!?]+$/g, "");

/** What to read aloud of an answer: its first sentences, with no links or marks. */
function aloud(text) {
  const t = String(text || "").replace(/```[\s\S]*?(?:```|$)/g, " ").replace(/https?:\/\/\S+/g, "a link").replace(/[*_`#|>~]+/g, "").replace(/\s*\n+\s*/g, ". ").replace(/\.\s*\./g, ".").replace(/\s+/g, " ").trim();
  if (t.length <= SPOKEN_MAX) return t;
  const cut = t.slice(0, SPOKEN_MAX), end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return end > 24 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(" "))}\u2026`;
}

class Voice {
  /** speech: desk-speech.js. tell(o): does something in the voice window. settings(): desk-voice-settings.js's.
      prompt(): words to expect. onSaid(words), onStop(), onNote(text), onChange(), onLevel(0 to 1), onHandsFree(on). */
  constructor({ speech, tell, settings, prompt = async () => "", onSaid, onStop, onNote, onChange = () => {}, onLevel = () => {}, onHandsFree = () => {}, now = () => Date.now() }) {
    Object.assign(this, { speech, tell, settings, prompt, onSaid, onStop, onNote, onChange, onLevel, onHandsFree, now });
    Object.assign(this, { id: 0, phase: "off", words: "", level: 0, held: false, pressedAt: 0, early: null, work: null, speaking: 0, hands: false, followUntil: 0, trial: null, took: 0, staying: false, begun: "" });
  }

  get listening() { return this.phase === "opening" || this.phase === "listening"; }
  state() { return { phase: this.phase, words: this.words, handsFree: this.hands && (this.staying || !this.listening), speaking: this.speaking > 0 }; }
  _to(phase, text = "") { this.phase = phase; this.words = text; this.onChange(); }

  /* --- the key and the button ------------------------------------------------- */
  press() { this.begun = ""; this._begin(true); }
  release() {
    if (!this.held) return;
    this.held = false;
    if (!this.listening) return;
    if (this.now() - this.pressedAt < TAP_MS) this.tapped();
    else this._end();
  }
  /** The key was only tapped: listen until they stop speaking. */
  tapped() { this.held = false; if (this.listening) this.tell({ do: "auto", id: this.id }); }
  /** The bar's microphone, or a second tap of the key. */
  toggle() { this.begun = ""; if (this.listening && !this.staying) this._end(); else this._begin(false); }

  _begin(held) {
    this.hush();
    if (this.listening && !this.staying) { this.held = false; this._end(); return; }
    const s = this.settings();
    if (!this.speech.has(s.model)) { this.onNote("Voice isn't set up yet. Open Vormir, Settings, Voice, and press Get."); return; }
    this._drop();
    this.id += 1;
    // With hands-free on, a press of the key is heard by itself, name or not, and hands-free goes on afterwards.
    this.staying = false;
    this.held = held;
    this.pressedAt = this.now();
    this._to("opening");
    this.tell({ do: "listen", id: this.id, microphone: s.microphone, auto: !held, stay: false, endMs: END_MS, waitMs: WAIT_MS, maxMs: MAX_MS });
    this.speech.warm(s.model).catch(() => {});             // what is wrong with it is said when it is needed
  }
  /** This listening is over: hands-free goes on, if it is on. */
  _rest() { this._to("off"); if (this.hands) this._handsFree(); }
  _end() { this.tell({ do: "finish", id: this.id }); }
  _drop() { if (this.work) this.work.abort(); this.work = null; this.early = null; }

  /** Stop was pressed, or Desktop went off: no listening, no reading, no talking, and no hands-free. */
  cancel() {
    this.hush();
    this._drop();
    this.begun = "";
    this._tried("");
    this.held = false;
    this.id += 1;
    this.tell({ do: "close" });
    if (this.phase !== "off") this._to("off");
    if (this.hands) { this.hands = false; this.onHandsFree(false); }
  }
  /** Desktop went off. */
  stop() { this.cancel(); this.speech.stop(); }

  /* --- hands-free --------------------------------------------------------------- */
  setHandsFree(on) {
    if (on === this.hands) return;
    if (on && !this.speech.has(this.settings().model)) { this.onNote("Voice isn't set up yet. Open Vormir, Settings, Voice, and press Get."); return; }
    this.hands = on;
    this.followUntil = 0;
    if (on) { this._drop(); this._handsFree(); this.onHandsFree(true); } else { this.hands = true; this.cancel(); }
  }
  _handsFree() {
    this.id += 1;
    this.early = null;
    this.staying = true;
    this._to("opening");
    this.tell({ do: "listen", id: this.id, microphone: this.settings().microphone, auto: true, stay: true, endMs: END_MS, waitMs: WAIT_MS, maxMs: MAX_MS });
  }

  /* --- what the voice window says --------------------------------------------------- */
  heard(ev) {
    if (ev.type === "spoken") { if (ev.id === this.speaking) this._spoken(); return; }
    if (ev.type === "gone") { if (this.phase !== "off" || this.speaking || this.hands) { Object.assign(this, { speaking: 0, hands: false, held: false }); this._drop(); this._to("off"); this.onHandsFree(false); if (!this._tried("")) this.onNote("The microphone window stopped. Try again."); } return; }
    if (ev.id !== this.id) return;
    if (ev.type === "open") this._to("listening", this.words);
    else if (ev.type === "level") this.onLevel(this.level = ev.level);
    else if (ev.type === "sofar") this._sofar(ev);
    else if (ev.type === "clip") this._clip(ev);
    else if (ev.type === "failed") { this._drop(); this.hands = this.held = false; this.onHandsFree(false); this._to("off"); this._tried(""); this.onNote(ev.why); }
  }

  async _read(samples) {
    const s = this.settings(), { signal } = this.work = this.work || new AbortController();
    return words(await this.speech.hear(samples, { model: s.model, language: s.language, prompt: await this.prompt().catch(() => ""), signal }));
  }

  // One at a time: the engine does them in turn, and an old one would hold up the one that counts.
  _sofar({ samples, voicedMs }) {
    if (this.early && !this.early.done) return;
    const early = this.early = { voicedMs, done: false, id: this.id };
    early.text = this._read(samples).then((text) => {
      early.done = true;
      if (this.early === early && this.phase === "listening" && !this.staying) this._to("listening", text);
      return text;
    });
    early.text.catch(() => { early.done = true; });
  }

  async _clip({ samples, voicedMs, spoke }) {
    const { id, early, staying } = this;
    this.held = false;
    if (!spoke) {
      if (staying) return;
      this._rest();
      const { begun } = this;
      this.begun = "";
      if (!this._tried("")) this.onNote(begun ? `I only heard \u201c${begun}\u201d. Say all of it in one go.` : "I didn't hear anything. Hold the key, then speak.");
      return;
    }
    const began = this.now();
    if (!staying) this._to("hearing", this.words);
    let text = "";
    try {
      // Nothing was said since the last pause: that reading is the whole of it.
      text = early && early.id === id && early.voicedMs === voicedMs ? await early.text : await this._read(samples);
    } catch (err) {
      if (id !== this.id) return;
      if (!staying) this._rest();
      this._tried("");
      this.onNote(err.message);
      return;
    }
    if (id !== this.id) return;                              // cancelled, or the user began again
    this.took = this.now() - began;
    if (this.early === early) this.early = null;
    if (staying) this._handsFreeSaid(text); else { this.work = null; this._rest(); this._said(text); }
  }

  _handsFreeSaid(text) {
    const named = NAME.test(text), rest = text.replace(NAME, "");
    // Talk that isn't for Vormir is forgotten here.
    if (!named && this.now() > this.followUntil) return;
    if (!bare(rest)) { this.followUntil = this.now() + FOLLOW_MS; this.onNote("Yes?"); return; }
    this._said(rest);
  }

  /** Listen once and answer the words, doing nothing with them: the settings' "Try it". */
  tryOnce() {
    this.cancel();
    return new Promise((resolve) => { this.trial = resolve; this._begin(false); if (!this.listening) this._tried(""); });
  }
  _tried(text) { const f = this.trial; this.trial = null; if (f) f(text); return !!f; }

  _said(text) {
    if (this._tried(text)) return;
    const now = bare(text.replace(NAME, "")), { begun } = this;
    this.begun = "";
    // The rest of it, or the whole of it again.
    const all = begun && !now.toLowerCase().startsWith(begun.toLowerCase().split(" ")[0]), plain = all ? `${begun} ${now}` : now;
    if (!plain) { this.onNote("I didn't catch that. Try again."); return; }
    if (HUSH.test(plain)) { this.hush(); return; }
    if (SLEEP.test(plain)) { this.setHandsFree(false); this.onNote("Hands-free is off."); return; }
    if (STOP.test(now)) { this.onStop(); return; }
    if (HALF.test(plain)) { this._more(plain); return; }
    this.onSaid(all ? plain : text);
  }

  /** Half a request: show it, and listen for the rest. */
  _more(begun) {
    this.begun = begun;
    this.followUntil = this.now() + FOLLOW_MS;
    if (!this.hands) this._begin(false);
    this._to(this.phase, `${begun} \u2026`);
  }

  /* --- speaking ------------------------------------------------------------------------ */
  /** Read an answer aloud, when the user wants that. spoken: they asked by voice. */
  answer(text, { spoken = false } = {}) {
    const s = this.settings(), what = aloud(text);
    if (this.hands) this.followUntil = this.now() + FOLLOW_MS;
    if (!what || s.speak === "off" || (s.speak === "voice" && !spoken)) return false;
    if (this.listening && !this.staying) return false;
    // It would hear itself.
    if (this.hands) { this.id += 1; this.early = null; this.tell({ do: "close" }); }
    this.speaking = (this.lastSpoken = (this.lastSpoken || 0) + 1);
    this.tell({ do: "speak", id: this.speaking, text: what, voice: s.voice, rate: s.rate, language: s.language });
    this.onChange();
    return true;
  }
  _spoken() {
    this.speaking = 0;
    this.followUntil = this.now() + FOLLOW_MS;
    if (this.hands) this._handsFree(); else this.onChange();
  }
  hush() {
    if (!this.speaking) return;
    this.tell({ do: "shush" });
    this.speaking = 0;
    if (this.hands) this._handsFree(); else this.onChange();
  }
}

/** "hands-free on", typed or said: true, "hands-free off": false, anything else: null. */
function handsFreeAsked(text) {
  const t = bare(String(text).replace(NAME, ""));
  return /^(?:turn on hands[- ]?free(?: mode)?|hands[- ]?free(?: mode)?(?: on)?|start listening|keep listening)$/i.test(t) ? true : SLEEP.test(t) ? false : null;
}

/** "stop", typed or said, alone: the task, not the music. */
const stopAsked = (text) => STOP.test(bare(String(text).replace(NAME, "")));

module.exports = { Voice, aloud, handsFreeAsked, stopAsked, NAME };
