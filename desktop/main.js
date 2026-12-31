/* Vormir for Windows: the chat app in its own window, with Helios on this PC.

   On launch it starts Vormir's server (desktop/serve.py) on a free local port,
   shows a frameless window whose title bar the page draws (the window controls
   included), and signs the window in with a token made for this launch only.
   The connectors (desktop/connectors.js) live here, as an MCP server Helios uses;
   Desktop (desk-connector.js) has a panic shortcut that switches it off from anywhere.

   Run it with:  npm start   (in this folder), or the Vormir shortcut.

   It runs from the project folder, so it follows the code as it changes (see
   watchSource): a page change reloads the window, a server change restarts the
   server, a change to this shell relaunches the app. VORMIR_LIVE=0 turns it off.
   Environment (optional):
     VORMIR_DATA_DIR  where Vormir keeps its data (default: the app's userData folder)
     VORMIR_PYTHON    the Python to run the server with (default: ../.venv)
     VORMIR_CONNECTOR_FILE  where to say where the connectors are (default: ~/.vormir/connector.json)
     VORMIR_HUD_CAPTURE=1   let screen recordings show Desktop's on-screen effects (for demos) */
"use strict";

const { app, BrowserWindow, ipcMain, shell, Menu, dialog, globalShortcut, Notification } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const net = require("node:net");
const http = require("node:http");
const crypto = require("node:crypto");
const { spawn, execFile } = require("node:child_process");
const { createConnectors } = require("./connectors");
const { ready: proxyReady } = require("./web-proxy");
const VOICE_FILES = require("./desk-voice-files.json");
const { shown, watched, freeKey, SPEAK } = require("./desk-voice-settings");
const { handsFreeAsked, stopAsked } = require("./desk-voice");
const { WAYS } = require("./desk-ways");
const { ownTask } = require("./desk-own");
const { realChanges } = require("./desk-follow");
const { showFile } = require("./show-file");

const ROOT = path.resolve(__dirname, "..");
const PYTHON = process.env.VORMIR_PYTHON || path.join(ROOT, ".venv", "Scripts", "python.exe");
const AGY = process.env.AGY_BIN || path.join(process.env.LOCALAPPDATA || "", "agy", "bin", "agy.exe");
const BRIDGE = path.join(__dirname, "mcp-bridge.js");
const CONNECTION_FILE = process.env.VORMIR_CONNECTOR_FILE || path.join(require("node:os").homedir(), ".vormir", "connector.json");
const SERVER_START_TIMEOUT_MS = 90000;
const UPDATE_CHECK_TIMEOUT_MS = 20000;
const SERVICE_TIMEOUT_MS = 45000;
const MCP_TIMEOUT_MS = 115000;           // a tool of an MCP server may work for a while; Helios's bridge waits 120 s

let win = null;
let server = null;
let origin = "";
let connectors = null;
let launch = null;       // { dataDir, port, token, mcp } of the running server
let restarting = false;

// A copy run with its own data folder (VORMIR_DATA_DIR, as in testing) has its own
// Electron profile too, so it can run beside the everyday app instead of handing over to it.
if (process.env.VORMIR_DATA_DIR) app.setPath("userData", path.join(path.resolve(process.env.VORMIR_DATA_DIR), "electron"));
// Only the first copy runs. A second one (Vormir opened again) only hands over: it starts no server and
// writes no port, and the running copy shows its window.
const firstCopy = app.requestSingleInstanceLock();
if (!firstCopy) app.quit();
app.on("second-instance", () => {
  if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return; }
  // No window to show (it was closed while something kept the app running): start Vormir afresh.
  app.relaunch();
  app.quit();
});
app.setAppUserModelId("space.vormir.desktop");
Menu.setApplicationMenu(null);

function freePort(wanted = 0) {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on("error", reject);
    s.listen(wanted, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

/* The same port every launch where it is free: the page's own settings (sidebar,
   mode, last chat) are kept per address, so a new port each time forgot them. */
async function stablePort(dataDir) {
  const file = path.join(dataDir, "port");
  const last = Number.parseInt((() => { try { return fs.readFileSync(file, "utf8"); } catch (e) { return ""; } })(), 10);
  let port = 0;
  if (last > 1024 && last < 65536) port = await freePort(last).catch(() => 0);
  if (!port) port = await freePort();
  fs.writeFileSync(file, String(port));
  return port;
}

function waitForServer(port, deadline) {
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (server && server.exitCode !== null) { reject(new Error(`Vormir's server stopped (exit ${server.exitCode}). See server.log.`)); return; }
      const req = http.get({ host: "127.0.0.1", port, path: "/healthz", timeout: 2000 }, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) resolve(); else retry();
      });
      req.on("error", retry);
      req.on("timeout", () => req.destroy());
    };
    const retry = () => (Date.now() > deadline ? reject(new Error("Vormir's server did not start in time. See server.log.")) : setTimeout(attempt, 400));
    attempt();
  });
}

function stopServer() {
  if (!server || server.exitCode !== null) return;
  try { execFile("taskkill", ["/F", "/T", "/PID", String(server.pid)], { windowsHide: true }); }
  catch (e) { server.kill(); }
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/* Is the code this app runs the latest on its branch? Compared without changing anything. */
function git(args) {
  return new Promise((resolve) => {
    execFile("git", ["-C", ROOT, ...args], { timeout: UPDATE_CHECK_TIMEOUT_MS, windowsHide: true },
      (err, stdout) => resolve(err ? null : String(stdout).trim()));
  });
}
async function updateState() {
  const head = await git(["rev-parse", "HEAD"]);
  const upstream = await git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  if (!head || !upstream) return { state: "unknown" };
  const [remote, ...branch] = upstream.split("/");
  const line = await git(["ls-remote", remote, `refs/heads/${branch.join("/")}`]);
  if (!line) return { state: "unknown" };
  const remoteSha = line.split(/\s+/)[0];
  if (remoteSha === head) return { state: "current" };
  // The remote commit is already part of this checkout: nothing to pull.
  const contained = await git(["merge-base", "--is-ancestor", remoteSha, head]);
  return contained !== null ? { state: "current" } : { state: "behind", branch: upstream };
}

/* The connectors reach Helios through the "vormir" server in AGY's own MCP settings
   (desktop/mcp-bridge.js). Added once, when the user agrees in the app. */
function agy(args) {
  return new Promise((resolve) => {
    execFile(AGY, args, { timeout: 30000, windowsHide: true },
      (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ""), err: String(stderr || (err && err.message) || "") }));
  });
}
async function bridgeState() {
  if (!fs.existsSync(AGY)) return { agy: false, registered: false };
  const r = await agy(["mcp", "list"]);
  return { agy: r.ok, registered: r.ok && /^vormir\s/m.test(r.out) };
}
async function registerBridge() {
  const r = await agy(["mcp", "add", "--env", "ELECTRON_RUN_AS_NODE=1", "vormir", process.execPath, BRIDGE]);
  if (!r.ok) throw new Error(`Helios's settings could not be changed: ${r.err.trim().slice(0, 300)}`);
  return bridgeState();
}

/* Where the bridge finds this launch's connector server. Removed on quit.
   A copy run with its own data folder (testing) leaves the shared file alone,
   unless VORMIR_SHARE_CONNECTOR=1; Helios still finds it through VORMIR_MCP_URL,
   which the server passes on to AGY and AGY to the bridge. */
const SHARE_CONNECTION = !process.env.VORMIR_DATA_DIR || !!process.env.VORMIR_CONNECTOR_FILE || process.env.VORMIR_SHARE_CONNECTOR === "1";
function writeConnection(mcp) {
  if (!SHARE_CONNECTION) return;
  fs.mkdirSync(path.dirname(CONNECTION_FILE), { recursive: true });
  fs.writeFileSync(CONNECTION_FILE, JSON.stringify({ url: mcp.url, token: mcp.token, pid: process.pid }), { mode: 0o600 });
}
// If another copy (one that crashed, or was killed) left the file pointing at itself, point it back here.
function healConnection(mcp) {
  if (!SHARE_CONNECTION) return;
  let pid = 0;
  try { pid = Number(JSON.parse(fs.readFileSync(CONNECTION_FILE, "utf8")).pid) || 0; } catch (e) { pid = 0; }
  if (pid === process.pid) return;
  let alive = false;
  if (pid) { try { process.kill(pid, 0); alive = true; } catch (e) { alive = false; } }
  if (!alive) writeConnection(mcp);
}
function removeConnection() {
  if (!SHARE_CONNECTION) return;
  try {
    const c = JSON.parse(fs.readFileSync(CONNECTION_FILE, "utf8"));
    if (c.pid === process.pid) fs.rmSync(CONNECTION_FILE, { force: true });
  } catch (e) { /* already gone */ }
}

/* The folders in the sidebar: folders on this PC that chats work in. The list is
   the user's, kept beside the data; the server checks each folder again. */
const MAX_FOLDERS = 50;
function foldersFile() { return path.join(launch ? launch.dataDir : app.getPath("userData"), "folders.json"); }
function readFolders() {
  try {
    const list = JSON.parse(fs.readFileSync(foldersFile(), "utf8"));
    return Array.isArray(list) ? list.filter((f) => typeof f === "string" && path.isAbsolute(f)).slice(0, MAX_FOLDERS) : [];
  } catch (e) { return []; }
}
function writeFolders(list) {
  const clean = [...new Set(list.filter((f) => typeof f === "string" && path.isAbsolute(f)))].slice(0, MAX_FOLDERS);
  fs.writeFileSync(foldersFile(), JSON.stringify(clean, null, 1));
  return clean;
}
async function pickFolder() {
  const res = await dialog.showOpenDialog(win, { title: "Open a folder in Vormir", properties: ["openDirectory", "createDirectory"] });
  if (res.canceled || !res.filePaths.length) return null;
  const folder = path.resolve(res.filePaths[0]);
  if (folder === ROOT || folder.startsWith(ROOT + path.sep) || ROOT.startsWith(folder + path.sep) || path.parse(folder).root === folder) {
    throw new Error("Pick a folder outside Vormir's own folder, and not a whole drive.");
  }
  return { folder, folders: writeFolders([folder, ...readFolders().filter((f) => f !== folder)]) };
}

/* Desktop on or off. While it is on, a global shortcut stops it from anywhere. */
const STOP_KEYS = [["Control+Alt+Escape", "Ctrl+Alt+Esc"], ["Control+Alt+Pause", "Ctrl+Alt+Pause"], ["Control+Shift+F12", "Ctrl+Shift+F12"]];
let stopKey = null;
function syncStopKey() {
  const on = connectors.desktop.enabled;
  if (on && !stopKey) {
    for (const [accel, label] of STOP_KEYS) {
      let ok = false;
      try { ok = globalShortcut.register(accel, () => stopDesktop(`you pressed ${label}`)); } catch (e) { ok = false; }
      if (ok) { stopKey = accel; connectors.desktop.shortcut = label; break; }
    }
    if (!stopKey) connectors.desktop.note("No stop shortcut was free (another app holds them): use the bar, or the Desktop button in Vormir.");
  } else if (!on && stopKey) {
    globalShortcut.unregister(stopKey);
    stopKey = null;
    connectors.desktop.shortcut = "";
  }
  if (!on) keepAwake(false);
  syncTalkKey();
  connectors.desktop.emitState();
}

/* Voice (desk-voice.js): while Desktop is on and the voice files are here, holding the talk key listens. */
let talkKey = "", talkWanted = "", talkCaught = false, talkTry = 0;      // the key that works, the one the user chose, and whether it is caught before another app gets it
async function syncTalkKey() {
  const { voiceSettings, speech, desktop } = connectors, { shortcut, model } = voiceSettings.get();
  const want = desktop.enabled && speech.has(model) ? shortcut : "";
  if (want === talkWanted && (talkKey || !want)) { if (desktop.enabled) watchKeys(); return; }
  const mine = ++talkTry, ask = (key) => { try { return globalShortcut.register(key, talkPressed); } catch (e) { return false; } };
  if (talkKey && !talkCaught) globalShortcut.unregister(talkKey);
  if (talkCaught && desktop.enabled) connectors.helper.call("take_key", { on: 0 }).catch(() => {});
  talkWanted = want;
  talkCaught = false;
  talkKey = want && ask(want) ? want : "";
  if (want && !talkKey) {
    // Another app asked Windows for it first. It is the user's talk key, so Vormir catches it before that app does.
    talkKey = want;
    talkCaught = true;
    const got = await watchKeys().then(() => connectors.helper.call("take_key", { on: 1 })).then((r) => r.taken === true, () => false);
    if (mine !== talkTry) return;
    if (got) desktop.note(`Another app uses ${shown(want)} too. While Desktop is on, it is Vormir's.`);
    else {
      talkCaught = false;
      talkKey = freeKey("", (key) => !!key && key !== want && ask(key));
      desktop.note(talkKey ? `Another app uses ${shown(want)}, so the talk key is ${shown(talkKey)}.` : "Every talk key is used by other apps: pick another in Vormir's Voice settings.");
    }
  }
  if (desktop.enabled) watchKeys();                      // Esc twice works with no talk key, too
  desktop.talkKey = talkKey ? shown(talkKey) : "";
  if (talkKey) connectors.voiceWindow.warm();
  desktop.emitState();
}
// The helper tells when the talk key is let go, and when Esc is pressed twice.
const watchKeys = () => connectors.helper.call("watch_keys", { talk: watched(talkKey || connectors.voiceSettings.get().shortcut) }).catch((err) => connectors.desktop.note(`Keys can't be watched: ${err.message}`));
function talkPressed() {
  const { voice, helper } = connectors;
  if (voice.held) return;
  voice.press();
  // Let go already (a tap, or Windows control was busy), or nobody can tell: it listens until the user stops speaking.
  const { id } = voice;
  if (voice.held) helper.call("talk").then((r) => r.held, () => false).then((held) => { if (!held && voice.id === id) voice.tapped(); });
}
function helperSaw(event) {
  const { desktop, voice } = connectors;
  if (event === "talk_down" && talkCaught && desktop.enabled) talkPressed();
  if (event === "talk_up") voice.release();
  if (event === "esc_twice" && desktop.enabled && (desktop.snapshot().active || desktop.thinking || voice.phase !== "off" || voice.speaking)) haltDesktop();
}
let overheard = "";                 // the last request, when it came from hands-free
let asking = null;                   // what Helios is answering, to time it
let spoken = false;                  // the request being answered was said aloud
function saidAloud(text) {
  if (!connectors.desktop.enabled) return;
  spoken = true;
  askHelios(text, { heard: true }).catch((err) => turnChanged("failed", err.message));
}
/** Something voice has to say: on the bar, and aloud when the user wants that. */
function voiceNote(text) {
  connectors.desktop.say(text);
  connectors.voice.answer(text, { spoken: true });
}
/** What the Desktop part of the settings shows. */
function aboutDesktop() {
  const { desktop, appNotes, instant, watches } = connectors;
  return { enabled: desktop.enabled, onlyMe: connectors.onlyMe.on, way: desktop.way, ways: Object.entries(WAYS).map(([way, w]) => ({ way, label: w.label, says: w.says })), notes: appNotes.all(), times: instant.times.list().slice(0, 5), watches: watches.list() };
}
async function voiceState() {
  const { speech, voiceSettings, voiceWindow, voice, desktop } = connectors, settings = voiceSettings.get();
  const known = speech.has(settings.model) ? await voiceWindow.about() : { voices: [], microphones: [] };
  return { settings, ...speech.state(), ...known, languages: VOICE_FILES.languages, speakChoices: SPEAK, ready: speech.has(settings.model), shortcut: shown(settings.shortcut), keyFree: !desktop.enabled || talkKey === settings.shortcut, keyNow: talkKey ? shown(talkKey) : "", keyShared: talkCaught, desktop: desktop.enabled, handsFree: voice.hands };
}
async function setVoice(changes) {
  const was = connectors.voiceSettings.get(), next = connectors.voiceSettings.set(changes);
  if (next.model !== was.model) connectors.speech.stop();
  if (next.microphone !== was.microphone) connectors.voice.cancel();
  await syncTalkKey();
  return voiceState();
}
async function installVoice(model) {
  await connectors.speech.install(model, (p) => send("voice:progress", p));
  return setVoice({ model });
}
async function removeVoice(model) {
  connectors.voice.stop();
  await connectors.speech.remove(model);
  const left = connectors.speech.state().models.find((m) => m.installed);
  return setVoice(left ? { model: left.name } : {});
}
// Minimised, Vormir's page slows right down, which keeps the computer cool. It runs at
// full speed only while Helios is answering, so the reply still reaches the bar.
function keepAwake(yes) {
  if (win && !win.isDestroyed()) win.webContents.setBackgroundThrottling(!yes);
}
function setDesktop(on) {
  const state = connectors.desktop.setEnabled(on === true);
  if (on !== true) { connectors.instant.halt(); connectors.voice.stop(); connectors.watches.clear(); connectors.consent.dropTalk(); }
  syncStopKey();
  return state;
}
function stopDesktop(why) {
  connectors.instant.halt();
  connectors.voice.stop();
  connectors.watches.clear();
  connectors.desktop.stop(why);
  connectors.talkHere.stop("Desktop was switched off.");
  connectors.consent.dropTalk();
  syncStopKey();
  if (win && !win.isDestroyed()) send("connector:desktop-stopped", { why });
}

/* A request written on the bar goes to Vormir's chat page, which sends it like any
   message. If the page doesn't take it (it is reloading, or shows something else), say so. */
const ASK_TIMEOUT_MS = 5000;
const TURN_PHASES = ["thinking", "done", "failed", "idle"];
const LEAVE_WAIT_MS = 1500;
let askTimer = null;
let halts = 0;                       // a request still on its way when Stop is pressed is dropped
// From the bar back to the app the user was in, so Helios types there. Not worth waiting
// long for: the first time, Windows control may still be starting.
function leaveBar() {
  const going = connectors.desktop.refocus(() => connectors.hud.bar.isFocused())
    .catch((err) => connectors.desktop.note(`Couldn't give the focus back: ${err.message}`));
  return Promise.race([going, new Promise((r) => setTimeout(r, LEAVE_WAIT_MS))]);
}
/* A task for Vormir's own Windows (desk-own.js): the user goes on with their own work. */
function giveTask(text, { overheard: anyone = false } = {}) {
  const { before } = connectors.own.task(text, { overheard: anyone });
  const open = connectors.own.state().phase === "ready";
  return before ? `I'll do that in my own Windows, after ${before === 1 ? "the task" : `the ${before} tasks`} before it.` : open ? "I'm doing that in my own Windows. Go on with your work." : "I'm opening my own Windows for that. Sign in there once, then go on with your work.";
}
function taskOver({ title, body, chatId }) {
  const note = new Notification({ title, body });
  note.on("click", () => { openVormir(); if (chatId) send("own:show-chat", { chatId }); });
  note.show();
  connectors.desktop.say(title);
}
/* The user switched their lock "only me" off right after it held back a WhatsApp conversation they had asked for: that
   begins now, as they asked it, without asking them again. */
/* The user's own words switched the lock "only me" off (desk-talk.js only_me): a WhatsApp conversation it held back just
   before begins now, in the chat in Vormir where they asked for it. Not when anything else was done. */
function resumed(r, offsBefore) {
  if (!r.handled) return r;
  // Anything else done at once is the next request: what was held is gone.
  if (connectors.onlyMe.on || (connectors.onlyMe.offs || 0) === offsBefore) { connectors.consent.dropTalk(); return r; }
  const again = connectors.consent.takeHeldTalk({ locked: true });
  return again ? { ...r, reply: `${r.reply} Now doing what you asked before.`, resume: again.text, resumeChat: again.chatId } : r;
}
async function askHelios(text, { heard = false } = {}) {
  const elsewhere = ownTask(text);
  if (elsewhere) {
    let said;
    try { said = giveTask(elsewhere, { overheard: heard && connectors.voice.hands }); } catch (err) { turnChanged("failed", err.message); return; }
    turnChanged("done", said);
    return;
  }
  // In hands-free anyone in the room is heard, a video too: that can ask for things, but not allow sending or deleting.
  overheard = heard && connectors.voice.hands ? text : "";
  connectors.consent.said(text, { overheard: !!overheard });
  const before = halts, hands = handsFreeAsked(text);
  if (!heard) spoken = false;
  if (stopAsked(text)) { haltDesktop(); return; }
  if (hands !== null) {
    connectors.voice.setHandsFree(hands);
    const done = connectors.voice.hands === hands;
    if (done) turnChanged("done", hands ? "Hands-free is on. Say \u201cVormir\u201d, then what you want." : "Hands-free is off.");
    return;
  }
  const busy = connectors.desktop.thinking && !connectors.instant.running;      // then it belongs to the reply under way
  connectors.desktop.asked();
  clearTimeout(askTimer);
  await leaveBar();
  if (!connectors.desktop.enabled) return;
  // What a ready-made function does (desk-instant.js) is over before Helios would have read it.
  if (busy) connectors.recipes.begin(null);               // its words lean on what is being done
  const offs = connectors.onlyMe.offs || 0;
  const quick = busy || halts !== before ? { handled: false } : resumed(await connectors.instant.handle(text, { from: "bar", sure: heard ? () => stillSure(text) : null }), offs);
  if (halts !== before) { connectors.desktop.turn("idle"); return; }
  const took = { text, heard: heard ? connectors.voice.took : 0 };
  if (quick.handled) {
    if (!/^how (?:fast|long)/i.test(text)) connectors.instant.times.add({ ...took, by: "Vormir", ms: quick.ms });
    asking = null;
    turnChanged("done", quick.reply);
    send("desktop:did", { text, reply: quick.reply, ms: quick.ms });
    if (quick.resume) send("desktop:ask", { text: quick.resume, note: "", chat: quick.resumeChat });
    return;
  }
  keepAwake(true);
  askTimer = setTimeout(() => turnChanged("failed", "Vormir's chat isn't ready. Open Vormir and try again."), ASK_TIMEOUT_MS);
  asking = { ...took, by: "Helios", from: Date.now() };
  const about = await connectors.context(text, { front: true });
  if (halts !== before) return;
  send("desktop:ask", { text, note: [quick.note, about].filter(Boolean).join("\n"), overheard: !!overheard && text === overheard });
}
// Heard wrong, "shut down" can't be taken back: it is shown first, for a moment, with Cancel.
function stillSure(text) {
  const { countdown } = connectors.voiceSettings.get();
  // Hands-free hears the room, a video too: then it is done only when the user presses the button.
  if (connectors.voice.hands) return connectors.hud.ask({ title: `\u201c${text.slice(0, 160)}\u201d`, reason: "Heard in hands-free mode. It can't be undone, so it waits for you.", heard: true });
  if (!countdown) return true;
  return connectors.hud.ask({ title: `\u201c${text.slice(0, 160)}\u201d`, reason: `It goes ahead in ${countdown} second${countdown === 1 ? "" : "s"}, unless you cancel it.`, countdown });
}
function turnChanged(phase, text) {
  if (!TURN_PHASES.includes(phase)) return;
  clearTimeout(askTimer);
  if (phase !== "thinking") { connectors.endTurn(); connectors.consent.end(); }
  keepAwake(phase === "thinking" && connectors.desktop.enabled);
  connectors.desktop.turn(phase, text);
  if (phase === "thinking" || !connectors.desktop.enabled) return;
  if (asking && asking.from) { connectors.instant.times.add({ ...asking, ms: Date.now() - asking.from }); asking = null; }
  if (phase !== "idle") connectors.voice.answer(text, { spoken });
  spoken = false;
}
// Stop on the bar: the step at once, then the reply behind it. Desktop stays on.
function haltDesktop() {
  const { hands } = connectors.voice;
  halts += 1;
  clearTimeout(askTimer);
  connectors.endTurn();
  connectors.consent.end();
  connectors.instant.halt();
  connectors.voice.cancel();
  connectors.desktop.halt();
  connectors.talkHere.stop("You pressed Stop.");
  connectors.consent.dropTalk();
  if (hands) connectors.desktop.say("Stopped. Hands-free is off.");
  // Stopping ends the helper, which watches the talk key: have it back before the next press.
  connectors.helper.start().catch(() => {});
  send("desktop:halt");
}
function openVormir() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.focus();
}

function fromApp(event) {
  const url = event.senderFrame && event.senderFrame.url;
  return !!(win && event.sender === win.webContents && url && origin && url.startsWith(origin + "/"));
}

function wireIpc() {
  const on = (channel, fn) => ipcMain.handle(channel, (event, ...args) => {
    if (!fromApp(event)) throw new Error("not allowed");
    return fn(...args);
  });
  on("win:minimize", () => win.minimize());
  on("win:toggle-maximize", () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
  on("win:close", () => win.close());
  on("win:state", () => ({ maximized: win.isMaximized() }));
  on("update:check", () => updateState());
  on("browser:show", (b) => {
    if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) return;
    const zoom = win.webContents.getZoomFactor();
    connectors.browser.show({ x: b.x * zoom, y: b.y * zoom, width: b.width * zoom, height: b.height * zoom });
  });
  on("browser:hide", () => connectors.browser.hide());
  on("browser:navigate", (url) => connectors.browser.navigate(url).then(() => true, (e) => { throw new Error(e.message); }));
  on("browser:history", (step) => (["back", "forward", "reload"].includes(step) ? connectors.browser.history(step) : null));
  on("browser:state", () => connectors.browser.state());
  // Each answers with the browser's state: a view itself cannot cross to the page.
  on("browser:new-tab", (url) => { connectors.browser.newTab(typeof url === "string" && url ? url : undefined); return connectors.browser.state(); });
  on("browser:switch-tab", (idx) => { if (Number.isInteger(idx)) connectors.browser.switchTab(idx); return connectors.browser.state(); });
  on("browser:close-tab", (idx) => { if (Number.isInteger(idx)) connectors.browser.closeTab(idx); return connectors.browser.state(); });
  on("desktop:set", (onOff) => {
    const was = connectors.desktop.enabled;
    const state = setDesktop(onOff === true);
    // The whole desktop is Helios's now: Vormir steps aside, and the bar stays over everything.
    if (state.enabled && !was) win.minimize();
    return state;
  });
  on("desktop:state", () => connectors.desktop.snapshot());
  on("desktop:instant", async (text) => {
    // With Desktop off too: what touches no window (the volume, a timer) is done at once all the same (desk-instant.js FREE).
    connectors.desktop.stopped = false;                       // they ask for something new
    const said = String(text), free = !connectors.desktop.thinking || connectors.instant.running;
    if (!free) connectors.recipes.begin(null);
    const offs = connectors.onlyMe.offs || 0;
    const r = free ? resumed(await connectors.instant.handle(said, { from: "chat" }), offs) : { handled: false };
    return r.handled ? r : { ...r, note: [r.note, await connectors.context(said)].filter(Boolean).join("\n") };
  });
  // Every message the user sends, as they wrote it: the only thing that can allow Helios to send or delete.
  // The chat page hands on what came from the bar, too: what was overheard stays overheard.
  on("desktop:said", (text) => { connectors.desktop.stopped = false; connectors.consent.said(String(text), { overheard: !!overheard && String(text) === overheard }); });
  on("desktop:about", () => aboutDesktop());
  on("desktop:way", (way) => { connectors.desktop.setWay(String(way)); return aboutDesktop(); });
  on("desktop:only-me", (onlyMe) => { connectors.onlyMe.set(onlyMe === true); return aboutDesktop(); });
  on("desktop:note", (app, text) => { connectors.appNotes.add(String(app), String(text)); return aboutDesktop(); });
  on("desktop:forget-note", (app, index) => { connectors.appNotes.forget(String(app), Number.isInteger(index) ? index : undefined); return aboutDesktop(); });
  on("desktop:check", () => connectors.check());
  on("desktop:asked", () => connectors.desktop.asked({ thinking: false }));
  on("desktop:turn", (phase, text, chatId) => {
    if (phase === "thinking" && Number.isInteger(chatId) && chatId > 0) connectors.setTurnChat(chatId);
    turnChanged(String(phase), String(text || ""));
  });
  // A conversation on WhatsApp on the user's desktop (desk-talk-here.js): its page sent a message, or couldn't.
  on("talk:began", (what) => connectors.talkHere.began({ id: Number(what.id), chatId: Number(what.chatId), queryId: String(what.queryId) }));
  on("talk:refused", (id, why) => connectors.talkHere.refused(Number(id), String(why)));
  on("connectors:state", () => connectors.enabled());
  on("folders:list", () => readFolders());
  on("folders:pick", () => pickFolder());
  on("folders:remove", (folder) => writeFolders(readFolders().filter((f) => f !== folder)));
  on("folders:reveal", (folder) => (readFolders().includes(folder) ? shell.openPath(folder) : ""));
  on("files:show", (file) => showFile(file, shell));
  on("connectors:bridge", () => bridgeState());
  on("connectors:register", () => registerBridge());
  on("own:state", () => connectors.own.state());
  on("own:task", (text) => giveTask(String(text)));
  on("own:take", (text) => { const t = ownTask(text); return t ? giveTask(t) : ""; });
  on("own:drop", (id) => connectors.own.drop(Number(id)));
  on("own:open", () => connectors.own.open());
  on("own:allow", () => connectors.own.allow());
  on("own:began", (what) => connectors.own.began({ id: what.id === undefined ? null : what.id, chatId: Number(what.chatId), queryId: String(what.queryId) }));
  on("own:refused", (id, why) => connectors.own.refused(Number(id), String(why)));
  on("own:message", (chatId, text) => connectors.own.message(Number(chatId), String(text)));
  on("own:watch", () => connectors.own.watch());
  on("own:hide", () => connectors.own.hide());
  on("own:stop", () => connectors.own.stop());
  on("own:end-talk", () => connectors.own.endTalk());
  on("own:close", () => connectors.own.close());
  on("voice:state", () => voiceState());
  on("voice:set", (changes) => setVoice(changes));
  on("voice:install", (model) => installVoice(String(model)));
  on("voice:cancel-install", () => connectors.speech.cancelInstall());
  on("voice:remove", (model) => removeVoice(String(model)));
  on("voice:try", () => connectors.voice.tryOnce());
  on("voice:hear-voice", (text) => connectors.voice.answer(String(text).slice(0, 200), { spoken: true }));
  // Windows' own voice typing (Win+H) writes into the focused message box. The user's
  // own click, so it goes straight to the helper, not through Helios's rules.
  on("dictate", () => connectors.helper.call("key", { keys: "win+h" }).then(() => true));
}

function createWindow() {
  const ico = path.join(__dirname, "vormir.ico");
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 880, minHeight: 560, show: false,
    frame: false, backgroundColor: "#000000", title: "Vormir",
    icon: fs.existsSync(ico) ? ico : path.join(ROOT, "static", "vormir", "icon-512.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  win.once("ready-to-show", () => win.show());
  for (const ev of ["maximize", "unmaximize", "enter-full-screen", "leave-full-screen"]) {
    win.on(ev, () => send("win:state", { maximized: win.isMaximized() }));
  }
  // Vormir has its own message box: the bar shows only over other apps.
  for (const ev of ["focus", "blur", "minimize"]) win.on(ev, () => connectors.hud.bar.setCovered(win.isFocused() && !win.isMinimized()));
  // The window shows only Vormir. Links elsewhere open in the user's browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !(origin && url.startsWith(origin + "/"))) shell.openExternal(url);
    else if (origin && url.startsWith(origin + "/")) return { action: "allow" };
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (origin && url.startsWith(origin + "/")) return;
    if (url.startsWith("file://")) return;
    e.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });
  win.on("closed", () => {
    win = null;
    // No window, no Stop button: Desktop goes off with it (and the app can then quit).
    if (connectors && connectors.desktop.enabled) stopDesktop("Vormir's window was closed");
    // Closing Vormir's window ends Vormir. Its hidden windows (the bar, the voice) would otherwise keep it
    // running unseen, and every new start would hand over to that copy with nothing to show.
    if (!app.isQuitting) app.quit();
  });
  win.loadFile(path.join(__dirname, "splash.html"));
}

/* A connected service (Spotify, npm, the user's MCP servers), called by the server, which holds the sign-ins.
   turn: for mcp, the chat the words came from and whether they were overheard. Its answer may hold pictures. */
async function callService(service, args, turn) {
  if (!launch) throw new Error("Vormir is still starting. Try again in a moment.");
  const res = await fetch(`http://127.0.0.1:${launch.port}/desktop/service`, {
    method: "POST", signal: AbortSignal.timeout(service === "mcp" ? MCP_TIMEOUT_MS : SERVICE_TIMEOUT_MS),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${launch.token}` },
    body: JSON.stringify({ service, args, turn }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Vormir's server answered ${res.status}.`);
  return service === "mcp" ? body : body.text;
}

function launchServer() {
  const { dataDir, port, token, mcp } = launch;
  const log = fs.openSync(path.join(dataDir, "server.log"), "a");
  const proc = spawn(PYTHON, [path.join(__dirname, "serve.py")], {
    cwd: ROOT, windowsHide: true, stdio: ["ignore", log, log],
    env: { ...process.env, PYTHONUTF8: "1", VORMIR_DATA_DIR: dataDir, PORT: String(port), DESKTOP_TOKEN: token,
      VORMIR_MCP_URL: mcp.url, VORMIR_MCP_TOKEN: mcp.token, VORMIR_OWN_MCP_URL: mcp.own.url, VORMIR_OWN_MCP_TOKEN: mcp.own.token },
  });
  fs.closeSync(log);
  proc.on("exit", (code) => {
    if (!app.isQuitting) connectors.own.lost();
    if (proc === server && win && !app.isQuitting && !restarting) send("server:exit", { code });
  });
  server = proc;
  return waitForServer(port, Date.now() + SERVER_START_TIMEOUT_MS);
}

/* Restart the server on the same port, so the window keeps its sign-in (the
   secret key is kept in the data folder) and its place, then reload the page. */
async function restartServer() {
  if (restarting || !launch) return;
  restarting = true;
  const old = server;
  try {
    if (old && old.exitCode === null) {
      const gone = new Promise((resolve) => old.once("exit", resolve));
      stopServer();
      await Promise.race([gone, new Promise((r) => setTimeout(r, 10000))]);
    }
    await launchServer();
    if (win) win.webContents.reloadIgnoringCache();
  } catch (err) {
    if (win) send("server:exit", { code: -1 });
  } finally {
    restarting = false;
  }
}

/* Follow the code while it changes. Each kind of file needs a different
   amount of restarting; a burst of saves is handled once. */
const LIVE_DEBOUNCE_MS = 400;
const LIVE_EXT = /\.(js|mjs|css|html|py|json|png|svg|webp|jpg|woff2?|cs|ps1)$/i;
function watchSource() {
  const pending = { page: false, server: false, shell: false }, changed = realChanges();
  let timer = null;
  const flush = () => {
    timer = null;
    const { page, server: srv, shell: sh } = pending;
    pending.page = pending.server = pending.shell = false;
    if (sh) { app.relaunch(); app.quit(); return; }
    if (srv) { restartServer(); return; }
    if (page && win && !restarting) win.webContents.reloadIgnoringCache();
  };
  const mark = (kind) => { pending[kind] = true; clearTimeout(timer); timer = setTimeout(flush, LIVE_DEBOUNCE_MS); };
  const watch = (dir, kindOf) => {
    try {
      fs.watch(dir, { recursive: true }, (event, file) => {
        if (!file || !LIVE_EXT.test(file) || /(^|[\\/])(__pycache__|node_modules|data)([\\/]|$)/.test(file)) return;
        const kind = kindOf(file.replace(/\\/g, "/"));
        if (kind && changed(path.join(dir, file))) mark(kind);
      });
    } catch (e) { /* a folder that can't be watched just isn't followed */ }
  };
  watch(path.join(ROOT, "static"), () => "page");
  watch(path.join(ROOT, "templates"), () => "page");       // serve.py turns template caching off
  watch(__dirname, (f) => (/^(main|preload|connectors|hud-preload|bar-preload|browse-steps|desk-[a-z-]+|voice|voice-preload|voice-tap)\.js$|^voice\.html$|^desk-voice-files\.json$|^desk-[a-z-]+\.(?:cs|ps1)$|^(overlay|approval|bar|bar-stage|gem|gem-skins|gem-view)\.(html|css|js)$/.test(f) ? "shell"
    : /^(serve|inproc_redis)\.py$/.test(f) ? "server" : null));
  fs.watch(ROOT, (event, file) => { if (/^(app|helios_session|service_tools|service_connectors|mcp_(?:client|auth|rules|servers))\.py$/.test(file || "") && changed(path.join(ROOT, file))) mark("server"); });
}

async function start() {
  const dataDir = process.env.VORMIR_DATA_DIR || path.join(app.getPath("userData"), "data");
  fs.mkdirSync(dataDir, { recursive: true });

  connectors = createConnectors({ getWindow: () => win, send, dataDir: () => dataDir, onStop: (why) => stopDesktop(why), service: callService,
    bar: { onAsk: askHelios, onWriting: () => send("desktop:writing"), onHalt: haltDesktop, onClose: () => setDesktop(false), onOpenApp: openVormir,
      onLeave: leaveBar, onTalk: () => { if (connectors.voice.hands) connectors.voice.setHandsFree(false); else connectors.voice.toggle(); },
      onResume: () => leaveBar().then(() => connectors.desktop.resume()) },
    tasks: { notify: taskOver },
    talk: { onSaid: saidAloud, onStop: haltDesktop, onNote: voiceNote, helios: bridgeState, onHandsFree: (on) => send("voice:hands-free", on) } });
  connectors.helper.onEvent = helperSaw;
  connectors.helper.onStart = () => {
    if (!connectors.desktop.enabled) return;
    const again = talkCaught;
    watchKeys().then(() => (again && talkCaught ? connectors.helper.call("take_key", { on: 1 }) : null)).catch((err) => connectors.desktop.note(`The talk key isn't Vormir's now: ${err.message}`));
  };
  wireIpc();
  createWindow();
  connectors.reminders.start();
  connectors.later.start();

  const mcp = { ...(await connectors.startServer()), own: await connectors.startServer({ inOwnWindows: true }) };
  writeConnection(mcp);
  setInterval(() => healConnection(mcp), 30000).unref();
  const port = await stablePort(dataDir);
  const token = crypto.randomBytes(24).toString("hex");
  origin = `http://127.0.0.1:${port}`;

  launch = { dataDir, port, token, mcp };

  try {
    await launchServer();
    // The code is followed from here on, also while the page is still loading: one that never quite finishes
    // would otherwise leave this copy deaf to every change.
    if (process.env.VORMIR_LIVE !== "0") watchSource();
    // A load that is cut short was replaced by another one (the page was reloaded): that is no failure to start.
    await proxyReady(win.webContents.session);
    await win.loadURL(`${origin}/desktop/enter?token=${token}`).catch((err) => { if (!/ERR_ABORTED/.test(err.message)) throw err; });
  } catch (err) {
    if (app.isQuitting || !win || win.isDestroyed()) return;       // closed while it was starting: nothing to show
    const page = `data:text/html;charset=utf-8,${encodeURIComponent(
      `<body style="background:#000;color:#ccc;font:14px system-ui;display:grid;place-items:center;height:100vh;margin:0">
       <div style="max-width:520px;text-align:center"><p>Vormir could not start.</p><p style="color:#888">${String(err.message).replace(/[<&]/g, "")}</p>
       <p style="color:#666">${dataDir.replace(/[<&]/g, "")}\\server.log</p></div></body>`)}`;
    win.loadURL(page).catch(() => { /* closed meanwhile */ });
  }
}

app.setAppUserModelId("space.vormir.desktop");
if (firstCopy) app.whenReady().then(start);
app.on("before-quit", () => {
  app.isQuitting = true;
  stopServer();
  removeConnection();
  if (connectors) { connectors.desktop.painter.kill(); connectors.helper.kill(); connectors.system.kill(); connectors.office.kill(); connectors.own.leave(); connectors.voice.stop(); connectors.voiceWindow.destroy(); connectors.hud.destroy(); }
});
app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => app.quit());
