/* Run by web-place.test.js inside Electron: the real browser panel with Desktop out of play, on a chessboard that is
   only a drawing to anyone who looks for names. Prints one line of JSON. */
"use strict";
const http = require("node:http");
const { app, BrowserWindow, nativeImage } = require("electron");
const { BrowserConnector } = require("../connectors");
const { Consent } = require("../desk-consent");

const BOARD = `<!doctype html><title>Chess</title><style>body{margin:0;height:3000px}#b{position:absolute;left:20px;top:40px;width:400px;height:400px;background:#769656}.p{position:absolute;width:50px;height:50px;background:#fff}</style>
<div id="b"><div class="p" id="pawn" style="left:200px;top:300px"></div></div><p id="log" style="position:absolute;top:450px"></p>
<script>const pawn = document.querySelector("#pawn"), b = document.querySelector("#b"), log = (t) => { document.querySelector("#log").textContent += t + ";"; };
  let picked = false, held = false; const sq = (e) => { const r = b.getBoundingClientRect(); return [Math.floor((e.clientX - r.x) / 50), Math.floor((e.clientY - r.y) / 50)]; };
  const put = ([x, y]) => { pawn.style.left = x * 50 + "px"; pawn.style.top = y * 50 + "px"; };
  b.addEventListener("pointerdown", (e) => { if (!e.isTrusted) return log("fake"); if (e.target === pawn) { picked = held = true; } else if (picked) { put(sq(e)); picked = false; log("clicked to " + sq(e)); } });
  addEventListener("pointermove", (e) => { if (held && e.buttons === 1) pawn.dataset.moved = "1"; });
  addEventListener("pointerup", (e) => { if (held && pawn.dataset.moved && sq(e).join() !== [pawn.offsetLeft / 50, pawn.offsetTop / 50].join()) { put(sq(e)); picked = false; log("dragged to " + sq(e)); } held = false; delete pawn.dataset.moved; });</script>`;
const PARTS = (port) => `<!doctype html><title>PAGETITLE</title><style>body{margin:0}body>*{position:absolute;width:100px;height:40px;margin:0}</style>
<button style="left:0;top:0" onclick="did('sent')"><b>Send</b></button><canvas id="c" style="left:120px;top:0"></canvas>
<iframe style="left:0;top:60px;border:0" src="http://localhost:${port}/other"></iframe><div class="g-recaptcha" style="left:120px;top:60px">box</div>
<div id="from" draggable="true" style="left:0;top:120px">card</div><div id="to" style="left:120px;top:120px">list</div><div id="swap" style="left:0;top:180px">calm</div><div aria-label="Trash" id="bin" style="left:120px;top:180px"></div>
<p id="log" style="left:0;top:240px;width:400px"></p><script>const did = (t) => { document.querySelector("#log").textContent += t + ";"; }; document.querySelector("#c").onclick = () => did("canvas");
  document.querySelector(".g-recaptcha").onclick = () => did("robot"); const to = document.querySelector("#to"); to.ondragover = (e) => e.preventDefault(); to.ondrop = (e) => did("dropped " + e.dataTransfer.getData("text")); document.querySelector("#from").ondragstart = (e) => e.dataTransfer.setData("text", "card");
  document.querySelector("#swap").onclick = () => did("swapped");</script>`;
const TRAPS = (port) => `<!doctype html><title>Traps</title><style>body{margin:0}body>*{position:absolute;width:100px;height:40px;margin:0;overflow:hidden}.row .bin{display:none;width:100px;height:40px;cursor:pointer}.row:hover .bin{display:block}</style>
<button id="pay" style="left:0;top:0">Pay now</button><div id="shut" style="left:120px;top:0"></div><div class="row" style="left:240px;top:0"><div class="bin" aria-label="Delete">x</div>mail</div>
<span id="lbl" hidden>Delete</span><button aria-labelledby="lbl" style="left:0;top:60px"></button><a href="#x" style="left:120px;top:60px;display:block"><i class="trash-icon" style="display:block;width:100px;height:40px;cursor:pointer"></i>A long line about a letter</a><button style="left:240px;top:60px"></button>
<div id="list" style="left:0;top:120px;overflow:auto"><p style="margin:0;height:40px">one</p><p style="margin:0;height:40px">two</p></div><button id="send" style="left:120px;top:120px">Send</button><div style="left:240px;top:120px;width:150px">Slide to pay</div><div id="plain" style="left:0;top:180px"></div>
<p id="log" style="left:0;top:240px;width:400px"></p><script>const did = (t) => { document.querySelector("#log").textContent += t + ";"; };
  for (const el of document.querySelectorAll("button,.bin,i")) el.addEventListener("click", (e) => { e.preventDefault(); did(el.id || "x"); });
  const s = document.querySelector("#shut").attachShadow({ mode: "closed" }); s.innerHTML = '<iframe style="border:0;width:100px;height:40px" src="http://localhost:${port}/other"></iframe>';
  document.querySelector("#plain").ondblclick = () => did("double");</script>`;
const DEEP = `<!doctype html><title>Deep</title><style>body{margin:0;height:4000px}body>*{position:absolute;left:0;width:100px;height:40px;margin:0}</style><canvas style="top:900px"></canvas><div id="shut" style="top:1000px"></div><p id="log" style="top:1100px"></p>
<script>const did = (t) => { document.querySelector("#log").textContent += t + ";"; }; document.querySelector("canvas").onclick = () => did("plain"); const s = document.querySelector("#shut").attachShadow({ mode: "closed" }); s.innerHTML = '<div style="width:100px;height:40px">closed</div>'; s.firstChild.onclick = () => did("shut");</script>`;
const LATE = `<!doctype html><title>Late</title><style>body{margin:0}body>*{position:absolute;width:100px;height:40px;margin:0}</style><div id="card" style="left:0;top:0">card</div><div id="own" draggable="true" style="left:0;top:60px">note</div><div id="zone" hidden style="left:200px;top:200px">Drop here to delete</div><p id="log" style="left:0;top:300px"></p>
<script>const did = (t) => { document.querySelector("#log").textContent += t + ";"; }, card = document.querySelector("#card"), zone = document.querySelector("#zone"), own = document.querySelector("#own"); let held = false;
  card.onpointerdown = () => { held = true; zone.hidden = false; }; addEventListener("pointermove", (e) => { if (held) { card.style.left = e.clientX - 50 + "px"; card.style.top = e.clientY - 20 + "px"; } });
  addEventListener("pointerup", (e) => { if (held && e.clientX > 200 && e.clientY > 200) did("deleted"); held = false; zone.hidden = true; });
  own.ondragstart = () => { zone.hidden = false; }; own.ondragend = () => { zone.hidden = true; }; zone.ondragover = (e) => e.preventDefault(); zone.ondrop = () => did("deleted");</script>`;
let port = 0;
const server = http.createServer((q, r) => { const u = new URL(q.url, "http://x"); r.setHeader("Content-Type", "text/html"); r.end(u.pathname === "/board" ? BOARD : u.pathname === "/traps" ? TRAPS(port) : u.pathname === "/deep" ? DEEP : u.pathname === "/late" ? LATE : u.pathname === "/framed" ? "<body style=\"margin:0\"><iframe style=\"border:0;width:300px;height:200px\" src=\"/inner\"></iframe>" : u.pathname === "/inner" ? "<body style=\"margin:0;height:2000px\"><canvas onclick=\"document.title='inner pressed'\" style=\"position:absolute;top:100px;width:100px;height:40px\"></canvas>" : u.pathname === "/other" ? "<body onclick=\"document.title='pressed'\">pay" : PARTS(port).replace("PAGETITLE", u.searchParams.get("t") || "Parts")); });

app.disableHardwareAcceleration();
app.on("window-all-closed", () => {});
const out = {};
app.whenReady().then(() => new Promise((r) => server.listen(0, r))).then(async () => {
  port = server.address().port;
  const home = `http://127.0.0.1:${port}`, win = new BrowserWindow({ show: false, x: -9000, y: 0, width: 1000, height: 700, skipTaskbar: true });
  win.setOpacity(0); win.setIgnoreMouseEvents(true); win.showInactive(); win.setPosition(-9000, 0);
  const browser = new BrowserConnector({ getWindow: () => win, onState() {}, onOpenRequest() {} }), js = (c) => browser.run(c);
  const log = () => js("document.querySelector('#log').textContent");
  const run = async (...steps) => { const r = await browser.steps.run({ steps, read_after: false }); return { failed: r.failed, done: r.done, picture: r.pictures.length ? nativeImage.createFromBuffer(Buffer.from(r.pictures.at(-1), "base64")).getSize() : null }; };
  // A place in the page -> the same one in the picture, as Helios would read it off.
  const at = (x, y) => { const s = browser.steps.places.shot; return [Math.round((x * s.width) / s.w), Math.round((y * s.height) / s.h)]; };
  const click = (x, y, more) => { const [a, b] = at(x, y); return { do: "click", x: a, y: b, ...more }; };
  const drag = (x, y, x2, y2) => { const [a, b] = at(x, y), [c, d] = at(x2, y2); return { do: "drag", x: a, y: b, to_x: c, to_y: d }; };
  const open = async (path) => { await browser.navigate(home + path); return run({ do: "look" }); };

  for (const where of ["room", "panel"]) {
    if (where === "panel") browser.show({ x: 100, y: 50, width: 600, height: 500 });
    await browser.navigate(`${home}/board`);
    const it = out[where] = { blind: (await run({ do: "click", x: 5, y: 5 })).failed };
    it.look = await run({ do: "look" });
    it.move = await run(click(245, 365), click(245, 265), { do: "look", wait: 50 });
    it.drag = await run(drag(245, 265, 245, 215));
    it.log = await log();
    await js("scrollTo(0, 100); 1");
    it.scrolled = (await run(click(245, 215))).failed;
  }
  browser.consent = new Consent();
  browser.consent.said("play a game of chess");
  browser.hide(); await open("/traps"); out.hiddenHover = (await run(click(290, 20))).failed; browser.show({ x: 100, y: 50, width: 600, height: 500 });
  browser.consent.said("play a game of chess");
  await open("/parts");
  out.send = (await run(click(50, 20))).failed;
  out.canvas = (await run(click(170, 20))).failed;
  out.frame = (await run(click(50, 80))).failed;
  out.robot = (await run(click(170, 80))).failed;
  out.card = (await run(drag(50, 140, 170, 140))).failed;
  out.bin = (await run(drag(50, 140, 170, 200))).failed;
  out.log = await log();
  // While it is asked, something else comes to that place.
  const allowed = browser.allowed.bind(browser);
  browser.allowed = async (s) => { const r = await allowed(s); await js("document.querySelector('#swap').textContent = 'Buy now'; 1"); return r; };
  out.swap = (await run(click(50, 200))).failed;
  browser.allowed = allowed;
  await open("/parts?t=Checkout");
  out.pay = (await run(click(170, 20))).failed;
  out.after = await log();
  const traps = out.traps = {};
  const trap = async (name, ...list) => { await browser.navigate("about:blank").catch(() => {}); await open("/traps"); traps[name] = (await run(...list.map((f) => f()))).failed; };
  await trap("payByDrag", () => drag(50, 20, 50, 20));
  await trap("payBySmallDrag", () => drag(20, 20, 80, 20));
  await trap("slideToPay", () => drag(50, 200, 300, 140));
  await trap("shut", () => click(170, 20));
  await trap("hover", () => click(290, 20));
  await trap("labelledby", () => click(50, 80));
  await trap("inner", () => click(170, 80));
  await trap("nameless", () => click(290, 80));
  await open("/traps"); await js("document.querySelector('#list').scrollTop = 40; 1"); traps.scrolled = (await run(click(50, 140))).failed;
  await open("/traps"); await js("location.hash = 'other'; 1"); traps.hash = (await run(click(50, 200))).failed;
  await open("/traps"); traps.log = await log();
  traps.twice = (await run(click(50, 200, { count: 2 }))).failed; traps.double = await log();
  browser.consent.end(); browser.consent.said("send it");
  await open("/traps"); traps.sendOnce = (await run(click(170, 140, { count: 2 }))).failed; traps.sent = await log();
  // A page that is scrolled and zoomed: the same things are found at the same places.
  browser.consent.end(); browser.consent.said("play a game of chess");
  const wc = browser.ensureView().webContents;
  for (const zoom of [1, 1.25]) {
    await browser.navigate(`${home}/deep`); wc.setZoomFactor(zoom); await js("scrollTo(0, 900); 1"); await run({ do: "look", wait: 300 });
    const it = traps[`deep${zoom}`] = { y: await js("scrollY") };
    it.shut = (await run(click(50, 120))).failed; it.plain = (await run(click(50, 20))).failed; it.log = await log();
    wc.setZoomFactor(1);
  }
  // A bin that shows itself only while something is dragged, both ways of dragging; and a frame that was scrolled before.
  await open("/late"); traps.latePull = (await run(drag(50, 20, 250, 220))).failed; traps.lateLog = await log();
  await open("/late"); traps.lateCarry = (await run(drag(50, 80, 250, 220))).failed; traps.lateCarryLog = await log();
  await browser.navigate(`${home}/framed`); await js("document.querySelector('iframe').contentWindow.scrollTo(0, 100); 1"); await run({ do: "look", wait: 200 });
  traps.framed = (await run(click(50, 20))).failed; traps.framedLog = await js("document.querySelector('iframe').contentDocument.title");
  out.outside = (await run({ do: "click", x: 99999, y: 5 })).failed;
  out.half = (await run({ do: "click", x: 5 })).failed;
}).catch((err) => { out.error = String(err.stack); }).finally(() => { process.stdout.write(`\nRESULT ${JSON.stringify(out)}\n`); app.exit(0); });
