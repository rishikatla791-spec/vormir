/* The user's own hands on the mouse and keyboard, while Helios works on the same desktop.

   Helios waits until they are done, and carries on by itself:
     - they moved the mouse away from where Helios left it, are moving it right now, or clicked or typed since
       Helios's last step: the step waits until their hands have been still for a moment;
     - they were in another app: the window the step is about comes back to the front, and the step is done;
     - they clicked or typed in an app since Helios last looked at it: it may look different now, so a step there isn't
       done, and none is until Helios has looked again. Nothing is clicked or typed where the user changed something.
   A step waits WAIT_MS at most and all the steps of one tool call LIST_WAIT_MS, since Vormir's bridge gives up on a
   tool after two minutes; Helios then asks again. After GIVE_UP long waits in a row the user clearly needs the PC:
   Desktop pauses until they press Resume.

   Errors from here have notDone: true (the step surely didn't happen) and why, for a sentence to the user.
   The helper only says when the user last did something and in which program, never what (desk-native.cs). */
"use strict";

const { AsyncLocalStorage } = require("node:async_hooks");
const policy = require("./desk-policy");

const STILL_MS = 1200;            // after moving the mouse
const DONE_MS = 3000;             // after a click or a key: people stop to think while they write
const MOVING_MS = 400;            // the mouse is being moved right now
const LOOK_MS = 120;
const WAIT_MS = 45000;
const LIST_WAIT_MS = 60000;
const LONG_MS = 20000;            // a wait that counts towards giving up
const GIVE_UP = 6;
const SETTLE_MS = 60;
const LET_GO_MS = 400;            // Enter or the button that asked, or answered a card, is let go just after
const HOLDING = "You're using the PC. I'll carry on when you stop.";
const WHY = "the user was using the PC just then, so Vormir left it alone.";
const POINTS = new Set(["click", "drag", "scroll"]);                  // they move the pointer
const LOOK_AGAIN = "The user used this app since you last looked at it, so it may be different now and this step was NOT done. They have finished. Look at it first (desktop_read or desktop_screenshot), then carry on with the task from this step, and leave what they wrote as it is. Don't ask them to press anything.";
const STILL_BUSY = "The user is still using the PC, so this step was NOT done yet. Nothing is wrong: call it again now. It waits for them and carries on by itself. Don't ask them to press anything.";
const HANDED_BACK = "The user has been using the PC for minutes, so Desktop paused and handed control back. Stop here, say what is done and what is left, and that they can press Resume.";
const NEW_ASK = "The user asked for something new meanwhile, so this step was NOT done.";
const OVER = "Helios's reply is over, so this step was NOT done.";

const undone = (message) => Object.assign(new Error(message), { notDone: true, why: WHY });
const ago = (v) => (Number.isFinite(v) && v >= 0 ? v : Infinity);
const pidOf = (win) => (win && win.pid ? Number(win.pid) : 0);
// What doesn't depend on what an app shows. Closing a window does: something may just have been written in it.
const anywhere = (spec) => spec.kind === "launch" || spec.kind === "clipboard" || (spec.kind === "window" && (spec.details || {}).action !== "close");
const oneCall = new AsyncLocalStorage();       // { ends, over }: when this tool call has waited long enough; what it left running has no such end

class UserHands {
  constructor(desk, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
    this.desk = desk;
    this.sleep = sleep;
    this.now = now;
    this.holding = "";               // what the bar says while a step waits
    this.turn = 0;
    this.reset();
  }

  /** Something new was asked, or Desktop was switched: what the user did before doesn't matter. */
  reset() {
    this.turn += 1;                  // a step that waits belongs to what was asked before
    this.base = this.now() + LET_GO_MS;
    this.since = this.base;          // Helios's last step in this request
    this.calm = 0;
    this.at = null;                  // the window Helios works in
    this.known = new Map();          // program -> when Helios last looked at it
    this.sawAll = 0;                 // the same for the whole screen: what lies on top, so for places in it only
    this.waits = 0;
    this.goOn = false;
  }

  /** The user pressed Resume while a step waits: no need to wait longer. */
  resume() { if (this.holding) this.goOn = true; return !!this.holding; }

  /** They answered a card, or added something in Vormir while Helios works: that isn't taking over. */
  settled() { this.calm = this.now(); }

  /** A drawing in Paint had the mouse, with clicks of its own: from here on it's the user's again. */
  drew() { this.base = this.since = this.now() + LET_GO_MS; }

  /** One tool call of Helios's, however many steps it has and however often they wait. */
  async inOneCall(work) {
    const call = { ends: this.now() + LIST_WAIT_MS, over: false };
    try { return await oneCall.run(call, work); } finally { call.over = true; }
  }

  /** Helios looked at this window (named: it asked for this one), or with whole at the screen, this one in front. */
  async looked(win, begun, { named = false, whole = false } = {}) {
    if (whole) this.sawAll = begun;
    if (!win || !win.handle || this._self(win)) return;
    const pid = pidOf(win);
    this.known.set(pid, begun);
    // In front because the user went there: that isn't the window Helios works in.
    const theirs = !named && this.at && this._uses((await this.desk._h("cursor").catch(() => null) || {}).used).some((u) => u.pid === pid && u.t > this.base);
    if (!theirs) this.at = win;
  }

  /** Helios did a step in this window, begun then: what the user did meanwhile still counts. */
  async worked(win, begun) {
    this.waits = 0;
    if (win && win.handle) {
      // A dialog of the same app that the step opened is where the next one goes.
      const front = await this.desk._foreground().catch(() => null);
      this.at = front && front.handle && pidOf(front) && pidOf(front) === pidOf(win) ? front : win;
    }
    this.since = Math.max(begun, this.base);
  }

  _self(win) { return this.desk.levelOf(win) === "self"; }

  /** The user's clicks and keys: the last one in each program, without those that only answered Vormir. */
  _uses(used) {
    const now = this.now(), own = this.desk.selfPids();
    return Object.entries(used && typeof used === "object" ? used : {})
      .map(([pid, ms]) => ({ pid: Number(pid), t: now - ago(ms), self: own.has(Number(pid)) }))
      .filter((u) => !(u.t <= this.calm + LET_GO_MS && (u.self || u.t >= this.calm - LET_GO_MS / 2)));
  }

  /** Did the user click or type in this program since Helios last looked at it? */
  _changed(look, pid, points) {
    if (!pid) return false;
    const seen = Math.max(this.base, points ? this.sawAll : 0, this.known.get(pid) || 0);
    // The wheel turns what is under the pointer, which matters to a step that goes by places on the screen.
    return [...this._uses(look.used), ...(points ? this._uses(look.over) : [])].some((u) => u.pid === pid && !u.self && u.t > seen);
  }

  _pressed(look) { return this._uses(look.used).some((u) => u.t > this.since); }

  _refuse() {
    this.desk.lastShot = null;       // places in the old picture are no good any more
    return undone(LOOK_AGAIN);
  }

  /** Before a step that clicks, types or opens something. Returns when it may go on; throws when it may not. */
  async before(spec) {
    const d = this.desk;
    if (d.alone || d.way !== "drive" || spec.here) return;
    let look = await d._h("cursor").catch(() => null);
    if (!look) return;               // the helper just stopped or started: the step itself says so
    const moved = policy.userTookOver(d.lastPointer, look, this.now());
    let pressed = this._pressed(look);
    if (!moved && !pressed && !(POINTS.has(spec.kind) && ago(look.idle) < MOVING_MS)) return;
    const about = spec.about ? spec.about() : this.at;
    // Only watching or writing in Vormir itself: what is done inside an app without the mouse needn't wait for that.
    if (spec.kind === "act" && !moved && await this._inVormir()) return;

    const answering = d.thinking, turn = this.turn, began = this.now(), call = oneCall.getStore();
    const until = Math.min(began + WAIT_MS, call && !call.over ? call.ends : Infinity);
    const alive = () => {
      if (turn !== this.turn) throw undone(NEW_ASK);
      if (answering && !d.thinking) throw undone(OVER);
    };
    try {
      while (ago(look.idle) < (pressed ? DONE_MS : STILL_MS) && !this.goOn) {
        if (this.now() > until) throw this._stillBusy(this.now() - began);
        if (!this.holding) { this.holding = HOLDING; d.note("Waiting: you're using the PC"); d.emitState(); }
        await this.sleep(LOOK_MS);
        alive();
        look = await d._h("cursor");
        pressed = pressed || this._pressed(look);
      }
    } finally {
      const waited = !!this.holding;
      this.holding = "";
      this.goOn = false;
      if (waited) d.emitState();
    }
    d.lastPointer = null;
    if (!pressed || anywhere(spec)) return;
    const back = await this._inFrontAgain(about, spec.kind === "act" && !this._changed(look, pidOf(about), false));
    alive();
    if (!back) throw this._refuse();
    this.since = this.now();
  }

  /** The step's window is known now: is it still as Helios last saw it? The last look before it is done. */
  async sure(spec, win) {
    const d = this.desk;
    if (d.alone || d.way !== "drive" || spec.here || anywhere(spec) || !pidOf(win)) return;
    const look = await d._h("cursor").catch(() => null);
    if (look && this._changed(look, pidOf(win), POINTS.has(spec.kind))) throw this._refuse();
  }

  async _inVormir() {
    const front = await this.desk._foreground().catch(() => null);
    return !!front && this._self(front);
  }

  /** The window a step is about, in front again if it isn't. False when it can't be. leave: it needn't be in front. */
  async _inFrontAgain(win, leave) {
    const d = this.desk;
    if (!win || !win.handle || leave) return true;
    const isIt = async () => { const f = await d._h("foreground").catch(() => null); return !!f && String(f.handle) === String(win.handle); };
    if (await isIt()) return true;
    try { await d._h("window", { handle: Number(win.handle), action: "focus" }); } catch (e) { return false; }
    await this.sleep(SETTLE_MS);
    return isIt();                   // they may have clicked elsewhere just then
  }

  _stillBusy(waited) {
    if (waited >= LONG_MS) this.waits += 1;
    if (this.waits < GIVE_UP) return undone(STILL_BUSY);
    this.waits = 0;
    this.desk.pause("you're using the PC");
    return undone(HANDED_BACK);
  }
}

module.exports = { UserHands, HOLDING };
