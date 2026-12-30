/* What Vormir's browser is to websites, and the small windows they open.

   Identity  it says what it is: Vormir, on the Chrome engine it really has. The page also tells sites the engine by
             itself (client hints), so another number in the name made it look like a forged browser, and sign-in pages
             refused it. WhatsApp turns away every name it doesn't know, so there it is the engine alone.
   Pop-ups   "Sign in with ..." opens a small window that reports back to the page that opened it (window.opener). It
             gets a real one, with a frame. Its title always begins with the site's address, as the user may type a
             password there: no page can hide it, or make the window look like Vormir's own.
             Helios has no way into it: signing in is the user's. */
"use strict";

const { app, session } = require("electron");
const { version } = require("./package.json");

const PARTITION = "persist:vormir-browser";
const MAX_POPUPS = 3;                  // a page that opens more isn't signing anyone in
const AGAIN_MS = 1000;                 // after one is closed, no other comes up at once
const LONG_HOST = 40;
const WIDTHS = [460, 520, 900], HEIGHTS = [400, 640, 760];         // least, usual, most
const HARMLESS = new Set(["clipboard-sanitized-write", "storage-access", "top-level-storage-access"]);
const WEB = /^https?:/i;
const ENGINE_ONLY = /^https:\/\/web\.whatsapp\.com(?:[/?#]|$)/i;

/** The name the engine has itself, with Vormir's in place of Electron's. url: the site that is told it. */
function identity(url = "", fallback = app.userAgentFallback, chrome = process.versions.chrome) {
  const system = (/^Mozilla\/5\.0 \([^)]*\)/.exec(fallback) || ["Mozilla/5.0 (Windows NT 10.0; Win64; x64)"])[0];
  return `${system} AppleWebKit/537.36 (KHTML, like Gecko) ${ENGINE_ONLY.test(url) ? "" : `Vormir/${version} `}Chrome/${chrome} Safari/537.36`;
}

/** The session all pages of Vormir's browser share, with its sign-ins. */
function webSession(partition = PARTITION) {
  const ses = session.fromPartition(partition);
  const name = identity();
  if (ses.getUserAgent() !== name) ses.setUserAgent(name);
  // A pop-up asks for its first page before anyone could name it: it takes the app's name.
  if (app.userAgentFallback !== name) app.userAgentFallback = name;
  return ses;
}

/** Before this page goes to url: the name for that site. True when it was another one until now. */
function nameFor(wc, url) {
  const name = identity(url), other = wc.getUserAgent() !== name;
  if (other) wc.setUserAgent(name);
  return other;
}

/** A link, a redirect or Back led to a site that is told another name: that name from now on. WhatsApp has turned the
    first one away by then, so it is asked once more. */
const STOPS_MS = 500;
const going = new Map();       // pages on their way to an address Vormir opened: their name is settled
function keep(wc) {
  if (wc.isDestroyed() || going.has(wc)) return;
  const url = wc.getURL();
  if (nameFor(wc, url) && ENGINE_ONLY.test(url)) wc.reload();
}
function keepName(wc) { wc.on("did-stop-loading", () => keep(wc)); }

/** Opens url under the name for it. The page that is left stops loading meanwhile, and may not take its own name back. */
async function goTo(wc, url) {
  const trip = {};
  going.set(wc, trip);
  // A page that is still loading would be asked for once more, under the new name. That it was cut off is told a moment
  // later, and would count as a failure of the next one.
  if (wc.isLoading() && wc.getUserAgent() !== identity(url)) {
    await new Promise((stopped) => { wc.once("did-stop-loading", stopped); setTimeout(stopped, STOPS_MS); wc.stop(); });
    await new Promise((r) => setImmediate(r));
    if (wc.isDestroyed()) return;
  }
  nameFor(wc, url);
  try { await wc.loadURL(url); } finally {
    if (going.get(wc) === trip) { going.delete(wc); if (!wc.isDestroyed() && !wc.isLoadingMainFrame()) keep(wc); }
  }
}

const hostOf = (url) => { try { return new URL(url).host; } catch (err) { return ""; } };   // about:blank has none

/** What the title of a pop-up says: whose page it is, before what the page calls itself. An empty one is its opener's,
    who can write anything in it. Of a long address the end counts. */
function popupTitle(url, title = "", opener = "") {
  const host = hostOf(url) || hostOf(opener) || "unknown page";
  const shown = host.length > LONG_HOST ? `\u2026${host.slice(-LONG_HOST)}` : host;
  const said = String(title).replace(/[\p{Cc}\p{Cf}]/gu, "").trim();       // nothing that turns the direction of the text
  return said && said !== host && !/^(?:https?:|about:blank)/i.test(said) ? `${shown} \u2014 ${said}` : shown;
}

/** The window for a pop-up. A page may ask for a size and nothing else: every other thing it could ask for (no frame, see
    through, over everything, off the screen, blocking Vormir) is settled here, as the engine would do what it asks. */
function popupWindow(features = "", around = null) {
  const asked = (name) => Number((new RegExp(`(?:^|[,\\s])(?:inner)?${name}\\s*=\\s*(\\d+)`, "i").exec(features) || [])[1]);
  const size = (name, [least, usual, most]) => Math.min(most, Math.max(least, asked(name) || usual));
  const width = size("width", WIDTHS), height = size("height", HEIGHTS);
  const place = around ? { x: Math.round(around.x + (around.width - width) / 2), y: Math.round(around.y + Math.max(0, (around.height - height) / 2)) } : { x: undefined, y: undefined, center: true };
  return { width, height, ...place, minWidth: WIDTHS[0], minHeight: HEIGHTS[0], maxWidth: WIDTHS[2], maxHeight: HEIGHTS[2], useContentSize: false,
    show: true, frame: true, transparent: false, opacity: 1, titleBarStyle: "default", titleBarOverlay: false, hasShadow: true, thickFrame: true, type: undefined, icon: undefined,
    closable: true, movable: true, resizable: true, focusable: true, minimizable: false, maximizable: false, fullscreen: false, fullscreenable: false, simpleFullscreen: false, kiosk: false,
    alwaysOnTop: false, modal: false, skipTaskbar: false, enableLargerThanScreen: false, autoHideMenuBar: true, acceptFirstMouse: false, disableAutoHideCursor: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, webviewTag: false, webSecurity: true, zoomFactor: 1, preload: undefined } };
}

class Popups {
  /** may(url, wc): may this page open a small window for this address now; go(url, wc): open it in the panel instead;
      parent(): Vormir's window; more: options for the window (tests). */
  constructor({ may, go, parent, more = {}, now = Date.now }) {
    Object.assign(this, { may, go, parent, more, now, open: new Set(), closedAt: 0 });
  }

  /** From now on the windows this page asks for are decided here. */
  watch(wc) {
    wc.setWindowOpenHandler(({ url, disposition, features }) => {
      const blank = !url || url === "about:blank";     // some pages open it first, and send it on afterwards
      const now = this.open.size < MAX_POPUPS && this.now() - this.closedAt >= AGAIN_MS;
      if (disposition === "new-window" && (blank || WEB.test(url)) && now && this.may(url, wc)) {
        const win = this.parent();
        return { action: "allow", overrideBrowserWindowOptions: { ...popupWindow(features, win && win.getBounds()), parent: win || undefined, title: popupTitle(url, "", wc.getURL()), ...this.more } };
      }
      if (!blank) this.go(url, wc);
      return { action: "deny" };
    });
    wc.on("did-create-window", (win) => this._take(win, wc));
    // Camera, place, other apps ...: not for a small window.
    wc.session.setPermissionRequestHandler((from, what, answer) => answer(![...this.open].some((w) => !w.isDestroyed() && w.webContents === from) || HARMLESS.has(what)));
  }

  _take(win, from) {
    const opener = from.getURL();
    this.open.add(win);
    win.on("closed", () => { this.open.delete(win); this.closedAt = this.now(); });
    win.setMenu(null);
    const wc = win.webContents;
    const name = (title) => { if (!win.isDestroyed()) win.setTitle(popupTitle(wc.getURL(), title, opener)); };
    win.on("page-title-updated", (e, title) => { e.preventDefault(); name(title); });
    wc.on("did-navigate", () => name(""));
    wc.on("will-navigate", (e, url) => { if (!WEB.test(url)) e.preventDefault(); });
    wc.on("will-prevent-unload", (e) => e.preventDefault());           // X always closes it
    wc.on("content-bounds-updated", (e) => e.preventDefault());        // it stays where the user can see it
    wc.setWindowOpenHandler(({ url }) => { if (WEB.test(url)) this.go(url, from); return { action: "deny" }; });
  }

  closeAll() { for (const win of [...this.open]) if (!win.isDestroyed()) win.close(); }
}

module.exports = { Popups, goTo, identity, keepName, nameFor, popupTitle, popupWindow, webSession, PARTITION, MAX_POPUPS };
