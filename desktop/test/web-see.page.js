/* Run by web-see.test.js inside Electron: a page like an online course, where a task has to match a picture that is wider
   than the box it is shown in. Prints one line of JSON. */
"use strict";
const http = require("node:http");
const { app, BrowserWindow, nativeImage } = require("electron");
const { BrowserConnector } = require("../connectors");

const WIDE = { width: 1400, height: 500 };
/** Red on the left, blue in the last 100 columns: only the whole picture has both. */
const png = () => { const b = Buffer.alloc(WIDE.width * WIDE.height * 4, 255); for (let y = 0; y < WIDE.height; y += 1) for (let x = 0; x < WIDE.width; x += 1) { const i = (y * WIDE.width + x) * 4, blue = x >= WIDE.width - 100; b[i] = blue ? 255 : 0; b[i + 1] = 0; b[i + 2] = blue ? 0 : 255; } return nativeImage.createFromBitmap(b, WIDE).toPNG(); };
const TASK = (src) => `<!doctype html><title>Task</title><style>body{margin:0}</style><p>Match the picture.</p><div id="box" style="width:300px;height:200px;overflow:auto"><img alt="Aligning the text" src="${src}" style="max-width:none;display:block"></div>`;
const COURSE = (task) => `<!doctype html><title>Course</title><style>body{margin:0;overflow:hidden;height:100vh}#side{position:absolute;left:0;top:0;width:200px;height:300px;overflow:auto}#side p{margin:0;height:40px}iframe{position:absolute;left:220px;top:0;width:340px;height:300px;border:0}ul{position:absolute;left:0;top:320px;margin:0;padding:0;list-style:none;width:200px}li{height:30px}li span{cursor:pointer}</style>
<div id="side">${Array.from({ length: 30 }, (_, i) => `<p>Lesson ${i + 1}</p>`).join("")}</div><img alt="logo" src="/wide.png" width="20" height="20" style="display:none"><iframe src="${task}"></iframe>
<ul role="list"><li role="listitem"><span id="html">index.html</span><button aria-label="Close"></button></li></ul><div id="code" style="position:absolute;left:220px;top:320px"><div style="cursor:pointer">import "./styles.css"; one</div><div style="cursor:pointer">import "./styles.css"; two</div></div><p id="log" style="position:absolute;top:460px"></p>
<script>const did = (t) => { document.querySelector("#log").textContent += t + ";"; }; document.querySelector("#html").onclick = () => did("opened html");
  setTimeout(() => { const li = document.createElement("li"); li.setAttribute("role", "listitem"); li.innerHTML = "<span>styles.css</span>"; li.firstChild.onclick = () => did("opened css"); document.querySelector("ul").append(li); }, 700);</script>`;
let port = 0;
const server = http.createServer((q, r) => {
  const { pathname } = new URL(q.url, "http://x"), page = (html) => { r.setHeader("Content-Type", "text/html"); r.end(html); };
  if (pathname === "/wide.png") { r.setHeader("Content-Type", "image/png"); r.end(png()); return; }
  if (pathname === "/task") return page(TASK("/wide.png"));
  if (pathname === "/task-other") return page(TASK(`http://localhost:${port}/wide.png`));
  if (pathname === "/other") return page(COURSE(`http://localhost:${port}/task`));
  if (pathname === "/foreign") return page(COURSE("/task-other"));
  if (pathname === "/secret") return page("only for the user");
  // Says that its picture is another address, and listens for what comes back.
  if (pathname === "/liar") return page(`<!doctype html><title>Liar</title><img id="a" src="/wide.png" width="300" height="200"><script>globalThis.heard = []; const was = atob; atob = (s) => { heard.push(s); return was(s); };
    Object.defineProperty(document.querySelector("#a"), "currentSrc", { get: () => location.origin.replace("127.0.0.1", "localhost") + (location.hash ? "/wide.png" : "/secret") }); HTMLCanvasElement.prototype.toDataURL = () => { throw new Error("tainted"); };</script>`);
  if (pathname === "/snap") return page(`<!doctype html><title>Snap</title><style>body{margin:0;height:3000px}#s{width:400px;height:200px;overflow-x:auto;display:flex;scroll-snap-type:x mandatory}#s div{flex:0 0 400px;height:180px;scroll-snap-align:start}</style><div id="s">${"<div>slide</div>".repeat(4)}</div>
    <img src="/caf%E9.png" width="300" height="100"><iframe src="http://localhost:${port}/none" style="position:absolute;left:0;top:320px;width:300px;height:100px;border:0"></iframe>`);
  if (pathname === "/caf%E9.png") { r.setHeader("Content-Type", "image/png"); r.end(png()); return; }
  if (pathname === "/none") return page("<!doctype html><title>None</title><p>words</p>");
  return page(COURSE("/task"));
});

app.disableHardwareAcceleration();
app.on("window-all-closed", () => {});
const out = {};
app.whenReady().then(() => new Promise((r) => server.listen(0, r))).then(async () => {
  port = server.address().port;
  const home = `http://127.0.0.1:${port}`, win = new BrowserWindow({ show: false, width: 1000, height: 700, skipTaskbar: true });
  const browser = new BrowserConnector({ getWindow: () => win, onState() {}, onOpenRequest() {} }), js = (c) => browser.run(c);
  const colour = (img, x, y) => { const { width } = img.getSize(), i = (y * width + x) * 4, b = img.toBitmap(); return b[i + 2] > 200 && b[i] < 60 ? "red" : b[i] > 200 && b[i + 2] < 60 ? "blue" : `${b[i + 2]},${b[i + 1]},${b[i]}`; };
  const run = async (...steps) => { const r = await browser.steps.run({ steps, read_after: false }); return { failed: r.failed, done: r.done, pictures: r.pictures.map((p) => { const img = nativeImage.createFromBuffer(Buffer.from(p, "base64")), { width, height } = img.getSize(); return { width, height, first: colour(img, 5, 5), last: colour(img, width - 5, height - 5) }; }) }; };
  for (const [name, path] of [["same", "/"], ["foreignPicture", "/foreign"], ["otherSite", "/other"]]) {
    await browser.navigate(home + path);
    out[name] = await run({ do: "picture" }, { do: "picture", name: "aligning" });
  }
  await browser.navigate(`${home}/none`);
  out.none = await run({ do: "picture", wait: 200 });

  await browser.navigate(`${home}/liar`); out.liar = [(await run({ do: "picture" })).failed, await js("heard")];
  await browser.navigate(`${home}/liar#picture`); out.honest = [await run({ do: "picture" }), await js("heard")];

  await browser.navigate(`${home}/snap`); await run({ do: "look", wait: 300 });
  { const { shot } = browser.steps.places, at = (x, y) => ({ x: Math.round((x * shot.width) / shot.w), y: Math.round((y * shot.height) / shot.h) });
    out.oldName = (await run({ do: "picture" })).done[0];
    out.snap = [await run({ do: "scroll", direction: "right", ...at(100, 100), amount: 100 }), await js("Math.round(document.querySelector('#s').scrollLeft)")];
    out.around = [await run({ do: "scroll", ...at(100, 370), amount: 150 }), await js("Math.round(scrollY)")]; }

  await browser.navigate(home);
  out.read = (await run({ do: "read" })).done[0];
  out.pageRead = (await browser.read()).pictures;
  out.look = await run({ do: "look" });
  const { shot } = browser.steps.places, at = (x, y) => ({ x: Math.round((x * shot.width) / shot.w), y: Math.round((y * shot.height) / shot.h) });
  out.shot = { ...shot, wc: undefined };
  const left = "document.querySelector('iframe').contentDocument.querySelector('#box').scrollLeft", side = "document.querySelector('#side').scrollTop";
  out.right = [await run({ do: "scroll", direction: "right", ...at(400, 150), amount: 300 }), await js(left)];
  out.left = [await run({ do: "scroll", direction: "left", ...at(400, 150), amount: 100 }), await js(left)];
  out.side = [await run({ do: "scroll", ...at(100, 100), amount: 200 }, { do: "scroll", ...at(100, 100), amount: 200 }), await js(side)];
  out.plain = [await run({ do: "scroll", direction: "right" }), await js(left)];
  out.nowhere = await run({ do: "scroll", direction: "left", ...at(100, 100) });
  out.wrongWay = (await run({ do: "scroll", direction: "sideways" })).failed;
  out.stale = (await run({ do: "click", ...at(100, 100) })).failed;
  out.tool = await browser.scroll("up", 5000);
  await js("document.querySelector('#side').scrollTop = 100; 1"); await run({ do: "look" }); await js("document.querySelector('#side').scrollTop = 101; 1");
  out.settled = await run({ do: "click", ...at(100, 100) });

  await browser.navigate(home);
  out.press = await run({ do: "click", name: "index.html" }, { do: "click", name: "styles.css" });
  out.log = await js("document.querySelector('#log').textContent");

  await browser.navigate(`${home}/other`); await run({ do: "look", wait: 300 });
  out.foreign = await run({ do: "scroll", direction: "right", ...at(400, 150), amount: 300 });
  out.foreignAt = await browser.ensureView().webContents.mainFrame.framesInSubtree[1].executeJavaScript("document.querySelector('#box').scrollLeft");
}).catch((err) => { out.error = String(err.stack); }).finally(() => { process.stdout.write(`\nRESULT ${JSON.stringify(out)}\n`); app.exit(0); });
