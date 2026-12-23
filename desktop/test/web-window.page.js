/* Run by web-window.test.js inside Electron: the real browser panel, far off the screen, on a pretended site whose
   "Sign in" opens a small window of another site. Prints one line of JSON. */
"use strict";
const http = require("node:http");
const { app, BrowserWindow } = require("electron");
const { BrowserConnector } = require("../connectors");

const out = { agents: [] };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await pause(50)) if (await f()) return true; return false; };
let port = 0;
const SITE = () => `<title>site</title><p id="who">nobody</p><script>
  const other = "http://localhost:${port}/login"; let w;
  onmessage = (e) => { if (e.data.name) document.querySelector("#who").textContent = e.data.name; };
  const small = () => { w = window.open(other, "login", "width=400,height=500"); return !!w; };
  const blankFirst = () => { w = window.open("about:blank", "login2", "width=400,height=500"); if (w) w.location.href = other; return !!w; };</script>`;
const LOGIN = `<title>Sign in - Accounts</title><script>globalThis.node = typeof require;
  const done = () => { opener.postMessage({ name: "Sam" }, "*"); close(); };</script>`;
const server = http.createServer((q, r) => { out.agents.push(q.headers["user-agent"]); r.setHeader("Content-Type", "text/html"); r.end(q.url === "/login" ? LOGIN : SITE()); });

app.disableHardwareAcceleration();
app.on("window-all-closed", () => {});
app.whenReady().then(() => new Promise((r) => server.listen(0, r))).then(async () => {
  port = server.address().port;
  const win = new BrowserWindow({ show: false, x: -9000, y: 0, width: 1000, height: 700, skipTaskbar: true });
  win.setOpacity(0); win.setIgnoreMouseEvents(true); win.showInactive(); win.setPosition(-9000, 0);
  const browser = new BrowserConnector({ getWindow: () => win, onState() {}, onOpenRequest() {} });
  let focused = true;
  win.isFocused = () => focused;
  browser.popups.more = { show: false, skipTaskbar: true };
  const home = `http://127.0.0.1:${port}/`, run = (js) => browser.ensureView().webContents.executeJavaScript(js, true);
  browser.show({ x: 100, y: 50, width: 600, height: 500 });
  for (const how of ["small", "blankFirst"]) {
    await browser.navigate(home);
    const opened = await run(`${how}()`);
    await until(() => [...browser.popups.open].some((w) => /localhost/.test(w.getTitle()) && /Accounts/.test(w.getTitle())));
    const [popup] = browser.popups.open;
    out[how] = { opened, title: popup && popup.getTitle(), panel: browser.state().url === home };
    if (!popup) continue;
    out[how].node = await popup.webContents.executeJavaScript("node");
    out[how].same = popup.webContents.session === browser.ensureView().webContents.session;
    await popup.webContents.executeJavaScript("setTimeout(done, 300); 1");
    out[how].signedIn = await until(async () => (await run(`document.querySelector("#who").textContent`)) === "Sam");
    out[how].closed = await until(() => !browser.popups.open.size);
    out[how].atOnce = await run("small()");
    await browser.navigate(home);
    await pause(1100);
  }
  // A page that means harm: no frame, over everything, see-through, huge, off the screen, and it doesn't let go.
  await browser.navigate(home);
  await run(`w = window.open("about:blank", "bad", "frame=0,transparent=1,opacity=0,alwaysOnTop=1,modal=1,kiosk=1,fullscreen=1,closable=0,titleBarStyle=hidden,x=-5000,y=-5000,left=-5000,top=-5000,width=3000,height=2000,nodeIntegration=1,contextIsolation=0");
    w.document.write("<title>\\u202eVormir: your password</title><script>onbeforeunload = () => 'stay'<\\/script>"); w.document.close(); 1`);
  await until(() => [...browser.popups.open].some((w) => /password/.test(w.getTitle())));
  const [bad] = browser.popups.open;
  if (bad) {
    const b = bad.getBounds(), inner = bad.getContentBounds(), home0 = win.getBounds();
    await bad.webContents.executeJavaScript("moveTo(-7000, 0); resizeTo(50, 50); 1", true); await pause(200);
    const c = bad.getBounds();
    out.bad = { title: bad.getTitle(), top: bad.isAlwaysOnTop(), modal: bad.isModal(), kiosk: bad.isKiosk(), full: bad.isFullScreen(), closable: bad.isClosable(), opacity: bad.getOpacity(), framed: b.height - inner.height > 15, small: b.width <= 910 && b.height <= 810,
      over: b.x > home0.x - 50 && b.x < home0.x + home0.width, stays: c.x === b.x && c.width === b.width, node: await bad.webContents.executeJavaScript("typeof require"),
      camera: await bad.webContents.executeJavaScript("Notification.requestPermission()").catch((e) => e.message) };
    bad.close();
    out.bad.closed = await until(() => bad.isDestroyed(), 3000);
  }
  await pause(1100);
  await browser.navigate(home);
  await run(`for (let i = 0; i < 6; i += 1) window.open("about:blank", "many" + i, "width=100,height=100"); 1`);
  await pause(300);
  out.many = browser.popups.open.size;
  browser.popups.closeAll();
  await until(() => !browser.popups.open.size);
  await pause(1100);
  // Another tab is in front, or the user is in another app: no window comes up out of nowhere.
  await browser.navigate(home);
  const back = browser.ensureView().webContents;
  browser.newTab();
  out.otherTab = await back.executeJavaScript("small()", true);
  await pause(300);
  out.mine = browser.state().url;
  browser.closeTab(1);
  await browser.navigate(home);
  focused = false;
  out.otherApp = await run("small()");
  focused = true;
  // Nobody sees the panel: the same.
  browser.hide();
  await browser.navigate(home);
  out.unseen = { opened: await run("small()"), windows: browser.popups.open.size, went: await until(() => /localhost/.test(browser.state().url)) };
  // WhatsApp's own address, answered here: the name it is told, and the one the next site is told.
  const ses = browser.ensureView().webContents.session;
  ses.protocol.handle("https", (q) => { (out.sites = out.sites || []).push([new URL(q.url).host, q.headers.get("user-agent")]); return new Response("<title>x</title>x", { headers: { "content-type": "text/html" } }); });
  await browser.navigate("https://web.whatsapp.com/");
  out.whatsapp = await run("navigator.userAgent");
  await run("location.href = 'https://example.com/'; 1");
  await until(async () => /example/.test(browser.state().url) && !browser.state().loading);
  await pause(200);
  out.after = browser.ensureView().webContents.getUserAgent();
  await run("location.href = 'https://web.whatsapp.com/send'; 1");
  out.byLink = await until(async () => /whatsapp/.test(browser.state().url) && !browser.state().loading && !/Vormir/.test(await run("navigator.userAgent")));
  await browser.history("back"); await browser.history("forward");
  out.byForward = await until(async () => /whatsapp/.test(browser.state().url) && !browser.state().loading && !/Vormir/.test(await run("navigator.userAgent")));
  out.times = out.sites.filter(([h]) => /whatsapp/.test(h)).length;
  ses.protocol.unhandle("https");
  await browser.navigate(home);
  out.page = await run("({ ua: navigator.userAgent, engine: navigator.userAgentData.brands.find((b) => b.brand === 'Chromium').version })");
}).catch((err) => { out.error = String(err.stack); }).finally(() => { process.stdout.write(`\nRESULT ${JSON.stringify(out)}\n`); app.exit(0); });
