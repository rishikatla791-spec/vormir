/* Where a page of Vormir's browser is when nobody can see the Browser panel: Vormir is minimised, the panel is closed, or
   something covers it. Without a place a page is 0 by 0: no picture can be taken of it, and an editor or a button counts as
   hidden. So it waits in a window that is never shown, with the size of an ordinary screen, and Helios can work on it while
   the user works somewhere else. The panel takes it back when it is shown again (BrowserConnector, connectors.js). */
"use strict";

const { BrowserWindow, nativeImage } = require("electron");

const SIZE = { width: 1280, height: 800 };
const FRAME_MS = 4000;
const HEAD_START_MS = 300;         // a page on the screen is drawn afresh well within this
const TRIES = 2;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

class WebRoom {
  /** getWindow: Vormir's own window. The room closes with it, so that it never keeps the app running. */
  constructor({ getWindow }) { this.getWindow = getWindow; this.win = null; this.view = null; }

  /** Give this page a place here. Does nothing when it is here already. */
  take(view) {
    if (this.view === view && this.win && !this.win.isDestroyed()) return;
    if (!this.win || this.win.isDestroyed()) {
      this.win = new BrowserWindow({ show: false, skipTaskbar: true, focusable: false, ...SIZE, webPreferences: { sandbox: true } });
      const main = this.getWindow();
      if (main && !main.isDestroyed()) main.once("closed", () => this.close());
    }
    this.leave(this.view);
    this.win.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, ...SIZE });
    this.view = view;
  }

  /** The page goes back to the panel, or is closed. */
  leave(view) {
    if (!view || this.view !== view) return;
    this.view = null;
    if (this.win && !this.win.isDestroyed()) this.win.contentView.removeChildView(view);
  }

  close() {
    this.view = null;
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
  }
}

const filled = (img) => { if (img.isEmpty()) throw new Error("the picture was empty"); return img; };

/** One picture, by whichever way gives it first. Drawing it afresh works for a panel that other windows cover, where the
    usual way (capturePage) fails; a page that stands still in the room is never drawn afresh, and there the usual way works. */
async function onePicture(wc) {
  const dbg = wc.debugger, ours = !dbg.isAttached();
  if (ours) dbg.attach("1.3");
  const afresh = dbg.sendCommand("Page.captureScreenshot", { format: "png" }).then((r) => filled(nativeImage.createFromBuffer(Buffer.from(r.data, "base64"))));
  const usual = pause(HEAD_START_MS).then(() => { wc.invalidate(); return wc.capturePage(); }).then(filled);
  const late = pause(FRAME_MS).then(() => { throw new Error("no picture in time"); });
  try { return await Promise.race([Promise.any([afresh, usual]), late]); }
  finally { late.catch(() => {}); if (ours && !wc.isDestroyed() && dbg.isAttached()) dbg.detach(); }
}

const busy = new WeakMap();        // one picture of a page at a time: two would share its debugger
/** A picture of the page, or an error that says there is none: an empty picture looks like an empty page. */
function picture(wc) {
  const next = (busy.get(wc) || Promise.resolve()).catch(() => {}).then(() => take(wc));
  busy.set(wc, next);
  return next;
}

/** Ask the engine itself about a page: ask(send) with send(command, what). In turn with the pictures of that page. */
function engine(wc, ask) {
  const next = (busy.get(wc) || Promise.resolve()).catch(() => {}).then(async () => {
    const dbg = wc.debugger, ours = !dbg.isAttached();
    if (ours) dbg.attach("1.3");
    const late = pause(FRAME_MS).then(() => { throw new Error("the page didn't answer"); });
    try { return await Promise.race([ask((command, what) => dbg.sendCommand(command, what)), late]); }
    finally { late.catch(() => {}); if (ours && !wc.isDestroyed() && dbg.isAttached()) dbg.detach(); }
  });
  busy.set(wc, next);
  return next;
}

async function take(wc) {
  let why = "";
  for (let i = 0; i < TRIES; i++) {
    try { return await onePicture(wc); } catch (err) { why = err.errors ? err.errors.map((e) => e.message).join(", ") : err.message; }
  }
  throw new Error(`No picture could be taken of the page (${why}). Read it with browser_read, and say that you couldn't look at it.`);
}

module.exports = { WebRoom, engine, picture };
