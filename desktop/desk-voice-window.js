/* The window that holds the microphone and the speaking voice (voice.html). It is never shown, is made the first time
   voice is used, and may do nothing but use the microphone. */
"use strict";

const path = require("node:path");
const { BrowserWindow, ipcMain, session } = require("electron");

const PARTITION = "vormir-voice";        // kept in memory only

class VoiceWindow {
  /** onHeard(what): everything the window tells (voice.js). */
  constructor({ onHeard }) {
    Object.assign(this, { onHeard, win: null, ready: false, queue: [], known: null, asking: [] });
    ipcMain.on("voice:heard", (e, what) => {
      if (!this._alive() || e.sender !== this.win.webContents || !what || typeof what !== "object") return;
      if (what.type === "ready") { this.ready = true; for (const o of this.queue.splice(0)) this.win.webContents.send("voice:do", o); return; }
      if (what.type === "about") { this.known = { voices: what.voices, microphones: what.microphones }; for (const f of this.asking.splice(0)) f(this.known); return; }
      this.onHeard(what);
    });
  }
  _alive() { return !!this.win && !this.win.isDestroyed(); }

  _open() {
    if (this._alive()) return;
    const ses = session.fromPartition(PARTITION);
    const mine = (contents) => this._alive() && contents === this.win.webContents;
    ses.setPermissionRequestHandler((contents, what, answer, about) => answer(mine(contents) && what === "media" && !(about.mediaTypes || []).includes("video")));
    ses.setPermissionCheckHandler((contents, what) => what === "media" && (!contents || mine(contents)));
    this.ready = false;
    const win = this.win = new BrowserWindow({ show: false, width: 200, height: 100, skipTaskbar: true, title: "Vormir voice",
      webPreferences: { partition: PARTITION, preload: path.join(__dirname, "voice-preload.js"), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" } });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    // If it crashes, the next use makes a new one; what was going on is told as failed.
    win.webContents.on("render-process-gone", () => { if (this.win === win) { this.destroy(); this.onHeard({ type: "gone" }); } });
    win.loadFile(path.join(__dirname, "voice.html"));
  }

  tell(o) {
    // Nothing to close in a window that was never made.
    if (!this._alive() && (o.do === "close" || o.do === "shush")) return;
    this._open();
    if (this.ready) this.win.webContents.send("voice:do", o); else this.queue.push(o);
  }

  /** Have it ready, so the first words aren't lost while it starts. The microphone stays closed. */
  warm() { this._open(); }

  /** The microphones and voices of this PC. */
  about(ms = 4000) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(this.known || { voices: [], microphones: [] }), ms);
      this.asking.push((known) => { clearTimeout(timer); resolve(known); });
      this.tell({ do: "about" });
    });
  }

  destroy() {
    const { win } = this;
    Object.assign(this, { win: null, ready: false, queue: [] });
    if (win && !win.isDestroyed()) win.destroy();
  }
}

module.exports = { VoiceWindow };
