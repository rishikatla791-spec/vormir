/* Run by desk-web-room.test.js inside Electron: the real browser panel in a window far off the screen, with the panel never
   opened, shown, minimised and closed. Prints one line of JSON: what could be seen and done each time. */
"use strict";
const http = require("node:http");
const { app, BrowserWindow } = require("electron");
const { BrowserConnector } = require("../connectors");

const PAGE = (colour) => `<!doctype html><title>${colour}</title><style>body{margin:0;background:${colour}}#m{width:300px;height:100px}</style><div id="m"></div>
<button onclick="document.body.style.background='rgb(0, 0, 255)'">Turn blue</button><script>let t="old"; const e = { getDomNode: () => document.querySelector("#m"), getOption: () => false, getValue: () => t, pushUndoStop() {},
  getModel: () => ({ getLanguageId: () => "css", uri: { path: "/a.css" }, getFullModelRange: () => 1 }), executeEdits: (w, [x]) => { t = x.text; } };
  globalThis.monaco = { editor: { EditorOption: { readOnly: 1 }, getEditors: () => [e] } };</script>`;
const server = http.createServer((q, r) => { r.setHeader("Content-Type", "text/html"); r.end(PAGE(q.url === "/green" ? "rgb(0, 255, 0)" : "rgb(255, 0, 0)")); });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const { nativeImage } = require("electron");

app.on("window-all-closed", () => { process.stdout.write(`\nRESULT ${JSON.stringify(out)}\n`); app.exit(0); });
const out = {};
app.disableHardwareAcceleration();
app.whenReady().then(() => new Promise((r) => server.listen(0, "127.0.0.1", r))).then(async () => {
  const home = `http://127.0.0.1:${server.address().port}`;
  const win = new BrowserWindow({ show: false, x: -9000, y: 0, width: 1000, height: 700, skipTaskbar: true });
  win.setOpacity(0); win.setIgnoreMouseEvents(true); win.showInactive(); win.setPosition(-9000, 0);
  const browser = new BrowserConnector({ getWindow: () => win, onState() {}, onOpenRequest() {} });
  const at = async (name) => {
    const img = nativeImage.createFromBuffer(Buffer.from(await browser.screenshot().catch((e) => { out[`${name}Error`] = e.message; return ""; }), "base64")), { width, height } = browser.steps.places.shot || { width: 0, height: 0 };
    const dot = width ? [...img.crop({ x: Math.round(width / 2), y: height - 9, width: 1, height: 1 }).toBitmap()].slice(0, 3).reverse() : null;
    const code = await browser.steps.run({ steps: [{ do: "code", text: name, wait: 500 }, { do: "code", wait: 500 }], read_after: false });
    out[name] = { size: [width, height], dot, code: code.failed || code.done[1], page: await browser.ensureView().webContents.executeJavaScript("[innerWidth, innerHeight]"), inPanel: win.contentView.children.includes(browser.ensureView()) };
  };
  const panel = { x: 100, y: 50, width: 600, height: 500 };
  await browser.navigate(`${home}/red`); await at("neverOpened");
  browser.show(panel); await pause(200); await at("shown");
  win.minimize(); await pause(400); await browser.steps.run({ steps: [{ do: "click", name: "Turn blue" }], read_after: false }); await at("minimised");
  win.restore(); win.setPosition(-9000, 0); await pause(400); await at("restored");
  // Maximised, minimised and back: Windows says "maximize" then, not "restore". Off the screen all the while.
  win.maximize(); await pause(400); win.minimize(); await pause(400); await at("maximisedThenMinimised");
  win.restore(); await pause(600); out.backMaximised = { inPanel: win.contentView.children.includes(browser._activeView()), max: win.isMaximized() };
  win.unmaximize(); await pause(300);
  // Two pictures asked for at once: both come.
  out.twoAtOnce = (await Promise.all([browser.screenshot(), browser.screenshot()])).map((s) => s.length > 100);
  browser.hide(); await browser.navigate(`${home}/green`); await at("closed");
  browser.newTab(`${home}/red`); await pause(500); await at("otherTab"); browser.closeTab(1); await at("tabClosed");
  win.destroy();                       // the room closes with it: window-all-closed prints the result
}).catch((err) => { process.stdout.write(`\nRESULT ${JSON.stringify({ error: String(err.stack) })}\n`); app.exit(1); });
