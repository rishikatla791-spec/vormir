/* Run by browse-steps.test.js inside Electron: a real page, in a window that is never shown.
   Prints one line of JSON: what each task did. */
"use strict";
const http = require("node:http");
const { app, BrowserWindow } = require("electron");
const { PageSteps } = require("../browse-steps");

const SHOP = `<!doctype html><title>Shop</title><h1>Shop</h1>
<form action="/results"><label for="q">Search the shop</label><input id="q" name="q"><button>Go</button></form>
<a href="/item">Blue lamp</a> <a href="/item"><b>Blue lamp</b></a> <a href="/a">Delete</a> <a href="/b">Delete</a>
<button disabled>Pay</button><button style="display:none">Hidden thing</button>
<label><input type="checkbox" id="gift"> Gift wrap</label>
<label>Size <select id="size"><option>Small</option><option>Medium</option><option>Large</option></select></label>
<div id="menu"></div><x-box></x-box><p id="late"></p>
<script>
  const menu = document.createElement("button"); menu.textContent = "More"; menu.setAttribute("aria-expanded", "false");
  menu.addEventListener("pointerdown", () => { document.querySelector("#late").textContent = "Menu is open"; }); document.querySelector("#menu").append(menu);
  customElements.define("x-box", class extends HTMLElement { connectedCallback() { const r = this.attachShadow({ mode: "open" }); r.innerHTML = '<input placeholder="Coupon"><span></span>';
    const i = r.querySelector("input"); i.addEventListener("input", () => { i.value = i.value.toUpperCase(); r.querySelector("span").textContent = "Coupon " + i.value + " is in"; }); } });
  setTimeout(() => { const b = document.createElement("button"); b.textContent = "Load reviews"; b.onclick = () => setTimeout(() => { document.querySelector("#late").textContent = "Reviews: great lamp"; }, 200); document.body.append(b); }, 400);
</script>`;
// Made like an online code editor: the editors keep their text to themselves, the file button is hidden, Save is a
// drawing without a name, Submit is no real button, and the result is in a frame of another site.
const CODE = `<!doctype html><title>Editor</title><style>.icon{cursor:pointer;width:20px;height:20px;display:inline-block}.monaco,.CodeMirror{width:300px;height:100px}</style>
<div><input type="file" accept="image/*" style="opacity:0;width:0;height:0"><svg class="icon uploadIcon"></svg><svg class="icon savesandpack"></svg><span class="icon" style="width:60px">Submit</span></div>
<ul id="files"><li class="icon" style="width:90px">index.html</li><li class="icon" style="width:90px">styles.css</li></ul>
<div class="monaco" id="m"></div><p id="did"></p><iframe id="out" width="300" height="100"></iframe>
<script>
  const texts = { "index.html": "<h1>Hi</h1>", "styles.css": "h1 { }\\n}" }; let open = "index.html", locked = false;
  const editor = { getDomNode: () => document.querySelector("#m"), getOption: () => locked, getValue: () => texts[open], pushUndoStop() {}, getModel: () => ({ getLanguageId: () => open.split(".")[1], uri: { path: "/" + open }, getFullModelRange: () => "all" }),
    executeEdits: (who, [e]) => { if (e.range === "all") texts[open] = e.text; } };
  globalThis.monaco = { editor: { EditorOption: { readOnly: 1 }, getEditors: () => [editor] } };
  const did = (t) => { document.querySelector("#did").textContent += t + ". "; };
  for (const li of document.querySelectorAll("li")) li.onclick = () => setTimeout(() => { open = li.textContent; locked = false; }, 300);
  document.querySelector(".savesandpack").addEventListener("click", () => did("Saved " + texts["styles.css"].length));
  document.querySelector("span.icon").onclick = () => did("SUBMITTED");
  const pick = document.querySelector("input"); pick.onchange = async () => { const f = pick.files[0]; did("Got " + f.name + " " + f.type + " " + (await f.text())); const li = document.createElement("li"); li.textContent = f.name; document.querySelector("#files").append(li); pick.value = ""; };
  document.querySelector("#out").src = "http://localhost:" + location.port + "/result";
</script>`;
const OTHERS = `<!doctype html><title>Others</title><style>div{width:300px;height:60px}</style><div class="CodeMirror" id="five" aria-label="Query"></div><div class="cm-editor" aria-label="Notes"><div class="cm-content"></div></div><div class="ace_editor" id="ace" aria-label="Locked"></div>
<script>let a = "select 1", b = "old note"; document.querySelector("#five").CodeMirror = { getValue: () => a, setValue: (t) => { a = t; }, getOption: () => false };
  const view = { state: { readOnly: false, doc: { get length() { return b.length; }, toString: () => b } }, dispatch: ({ changes: c }) => { b = b.slice(0, c.from) + c.insert + b.slice(c.to); } }; document.querySelector(".cm-content").cmView = { view };
  document.querySelector("#ace").env = { editor: { getValue: () => "fixed", setValue() {}, getReadOnly: () => true } };</script>`;
const SLOW_MS = 5000;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/slow.png") { setTimeout(() => res.end(), SLOW_MS); return; }
  res.setHeader("Content-Type", "text/html");
  if (url.pathname === "/results") { const q = url.searchParams.get("q"); setTimeout(() => res.end(`<title>Results</title><h1>Results for ${q.replace(/</g, "")}</h1><a href="/item">First lamp</a>`), 300); return; }
  if (url.pathname === "/item") { res.end('<title>Lamp</title><h1>Blue lamp</h1><p>Costs 20 euro</p><img src="/slow.png" width=9 height=9>'); return; }
  if (url.pathname === "/code") { res.end(CODE); return; }
  if (url.pathname === "/others") { res.end(OTHERS); return; }
  if (url.pathname === "/result") { res.end("<h1>Image Background without Repetition</h1>"); return; }
  res.end(SHOP);
});

app.disableHardwareAcceleration();
app.whenReady().then(() => new Promise((r) => server.listen(0, "127.0.0.1", r))).then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  const home = `http://127.0.0.1:${server.address().port}/`;
  const browser = { attached: true, ensureView: () => win, address: (u) => (u.startsWith("/") ? home + u.slice(1) : u), onOpenRequest() {}, scroll: async () => {}, allowed: async () => null };
  const steps = new PageSteps(browser), out = {};
  const task = async (name, list, signal) => { const t = Date.now(); out[name] = { ...await steps.run({ steps: [{ do: "open", url: "/" }, ...list] }, signal), ms: Date.now() - t }; };
  await task("search", [{ do: "fill", name: "Search the shop", text: "desk lamp", submit: true }, { do: "expect", text: "Results for desk lamp" }, { do: "click", name: "First lamp" }, { do: "expect", text: "Costs 20 euro", url: "/item" }, { do: "back" }, { do: "expect", text: "Results for desk lamp" }]);
  await task("same", [{ do: "click", name: "Blue lamp" }, { do: "read", find: "Costs" }]);
  await task("form", [{ do: "check", name: "gift wrap" }, { do: "check", name: "gift wrap", on: true }, { do: "choose", name: "size", option: "large" }, { do: "fill", name: "coupon", text: "SAVE5" }, { do: "expect", text: "Coupon SAVE5 is in" }, { do: "click", name: "more" }, { do: "expect", text: "menu is open" }, { do: "click", name: "Load reviews" }, { do: "expect", text: "great lamp" }]);
  await task("rewrites", [{ do: "fill", name: "coupon", text: "save5" }]);
  await task("two", [{ do: "click", name: "delete" }]);
  await task("grey", [{ do: "click", name: "pay", wait: 200 }]);
  await task("hidden", [{ do: "click", name: "hidden thing", wait: 200 }]);
  await task("option", [{ do: "choose", name: "size", option: "huge" }]);
  const stop = new AbortController(); setTimeout(() => stop.abort(), 700);
  await task("stopped", [{ do: "expect", text: "never there" }, { do: "click", name: "more" }], stop.signal);
  const at = async (name, url, list) => { out[name] = await steps.run({ steps: [{ do: "open", url }, ...list] }); };
  const CSS = "body {\n  text-align: center;\n}\n";
  await at("code", "/code", [{ do: "click", name: "styles.css" }, { do: "code", has: "h1 { }", text: CSS }, { do: "code" }, { do: "click", name: "save" }, { do: "expect", text: `Saved ${CSS.length}` }]);
  await at("wrongFile", "/code", [{ do: "code", has: "h1 { }", text: CSS, wait: 300 }]);
  await at("noEditor", "/", [{ do: "code", text: "x", wait: 200 }]);
  await at("frame", "/code", [{ do: "expect", text: "Image Background without Repetition" }, { do: "read", find: "without Repetition" }]);
  await at("which", "/others", [{ do: "code", text: "x" }]);
  await at("others", "/others", [{ do: "code", name: "query", text: "select 2" }, { do: "code", name: "query" }, { do: "code", name: "notes", text: "new note" }, { do: "code", name: "notes" }, { do: "code", name: "locked", text: "x" }]);
  // What is pressed is asked about by the name it shows, also when it is no real button.
  const asked = []; browser.allowed = async (s) => { asked.push(s.label); if (/submit/i.test(s.label)) throw new Error("Not pressed: held back."); return null; };
  await at("submit", "/code", [{ do: "click", name: "submit" }]);
  out.asked = asked; browser.allowed = async () => null;
  const files = []; browser.fileToGive = async (file, host) => { files.push([file, host]); if (/secret/.test(file)) throw new Error("Not uploaded: held back."); return { name: "field.png", type: "image/png", data: Buffer.from("PIXELS").toString("base64") }; };
  await at("upload", "/code", [{ do: "upload", file: "Downloads\\field.png" }, { do: "expect", text: "Got field.png image/png PIXELS" }]);
  await at("uploadHeld", "/code", [{ do: "upload", file: "Downloads\\secret.png" }]);
  await at("uploadNowhere", "/", [{ do: "upload", file: "Downloads\\field.png", wait: 200 }]);
  out.files = files; out.host = new URL(home).host;
  process.stdout.write(`\nRESULT ${JSON.stringify(out)}\n`);
  app.exit(0);
}).catch((err) => { process.stdout.write(`\nRESULT ${JSON.stringify({ error: String(err.stack) })}\n`); app.exit(1); });
