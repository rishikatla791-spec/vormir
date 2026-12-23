/* Run by desk-whatsapp-web.page.test.js inside Electron: waPage() on a page built like WhatsApp Web, in a window that is
   never shown. Prints one line of JSON: what each step saw. */
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { app, BrowserWindow } = require("electron");
const { waPage } = require("../desk-whatsapp-web");

const PAGE = `<!doctype html><meta charset="utf-8"><title>WhatsApp</title><div id="app">
<div id="side"><div contenteditable="true" role="textbox" aria-label="Search input textbox"></div></div>
<div id="pane-side"><div role="list" id="list"></div></div><div id="slot"></div></div>
<script>
  const people = ["Sainaath 📚", "Vishnu Kumar", "Rishi (You)"];
  const list = document.querySelector("#list"), search = document.querySelector("#side [contenteditable]");
  const row = (name) => { const r = document.createElement("div"); r.setAttribute("role", "listitem"); r.innerHTML = '<div role="button" tabindex="0"><span dir="auto" title=""></span><span>12:54</span></div>'; r.querySelector("span[title]").title = name; r.querySelector("span[title]").textContent = name; r.querySelector("[role=button]").addEventListener("mousedown", () => openChat(name)); return r; };
  const draw = () => { const q = search.innerText.trim().toLowerCase(); list.innerHTML = ""; if (q) { const h = document.createElement("div"); h.innerHTML = "<div><span>Chats</span></div>"; list.append(h); } for (const p of people.filter((p) => !q || p.toLowerCase().includes(q))) list.append(row(p)); };
  search.addEventListener("input", () => setTimeout(draw, 80)); draw();
  function openChat(name) {
    document.querySelector("#slot").innerHTML = '<div id="main"><header><div role="button"><span dir="auto" title=""></span></div>' + (name.endsWith("(You)") ? "<span>Message yourself</span>" : "") + '</header><div id="msgs"></div><footer><div contenteditable="true" role="textbox" aria-label="Type a message"></div><button aria-label="Send"><span data-icon="send"></span></button></footer></div>';
    const t = document.querySelector("#main header span[title]"); t.title = name; t.textContent = name;
    const msgs = document.querySelector("#msgs");
    const add = (mine, text, time, pic) => { const d = document.createElement("div"); d.setAttribute("role", "row"); d.innerHTML = '<div data-id="' + (mine ? "true_" : "false_") + (msgs.children.length + 1) + '_X"><div class="' + (mine ? "message-out" : "message-in") + '">' + (pic ? '<img src="' + pic + '"><span>' + time + '</span>' : '<div class="copyable-text" data-pre-plain-text="[' + time + ', 23/12/2026] ' + (mine ? "Rishi" : name) + ': "><span class="selectable-text"><span>' + text + '</span></span></div><span>' + time + '</span>') + '</div></div>'; msgs.append(d); };
    add(false, 'hi ra <img alt="👋" src="data:,">', "12:50"); add(true, "hello", "12:51");
    const c = document.createElement("canvas"); c.width = 40; c.height = 30; const g = c.getContext("2d"); g.fillStyle = "red"; g.fillRect(0, 0, 40, 30);
    c.toBlob((b) => add(false, "", "12:52", URL.createObjectURL(b)));
    document.querySelector("#main footer button").addEventListener("click", () => { const box = document.querySelector("#main footer [contenteditable]"); add(true, box.innerText.trim(), "12:55"); box.innerHTML = ""; });
  }
</script>`;

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vx-wa-")), "wa.html");
  fs.writeFileSync(file, PAGE);
  const win = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  await win.loadFile(file);
  const run = (op, arg = {}) => win.webContents.executeJavaScript(`(${waPage.toString()})(${JSON.stringify(op)}, ${JSON.stringify(arg)})`, true);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};
  try {
    out.state = await run("state");
    out.before = await run("chat", { kept: 60 });
    out.typed = await run("type", { target: "search", text: "sainaath" });
    await wait(300);
    out.rows = await run("rows");
    out.wrongOpen = await run("open", { index: 1, name: "Vishnu Kumar", press: true });
    out.open = !!(await run("open", { index: 1, name: "Sainaath 📚", press: true }));
    await wait(300);
    out.chat = await run("chat", { kept: 60 });
    out.draft = await run("type", { target: "message", text: "kya scene ra" });
    out.changed = await run("send", { to: "Sam", text: "kya scene ra" });
    out.otherWords = await run("send", { to: "Sainaath 📚", text: "something else" });
    out.sent = await run("send", { to: "Sainaath 📚", text: "kya scene ra" });
    await wait(100);
    out.after = await run("chat", { kept: 60 });
    const pic = out.after.messages.find((m) => m.media);
    out.picture = pic ? (await run("picture", { id: pic.id, max: 1280, quality: 0.85 }) || "").length : -1;
    out.cleared = await run("type", { target: "search", text: "" });
    await wait(300);
    out.shapeBefore = await run("shape");
    // A real click, as Electron makes it, in a window that is never shown.
    await run("type", { target: "search", text: "vishnu" }); await wait(300);
    const at = await run("open", { index: 1, name: "Vishnu Kumar" });
    for (const type of ["mouseMove", "mouseDown", "mouseUp"]) win.webContents.sendInputEvent({ type, x: at.x, y: at.y, button: "left", clickCount: 1 });
    await wait(400);
    out.clicked = (await run("chat", { kept: 1 })).to;
    await run("type", { target: "search", text: "" }); await wait(300);
    out.own = (await run("open", { index: 2, name: "Rishi (You)", press: true })) && (await wait(300), await run("chat", { kept: 60 })).own;
  } catch (err) { out.error = String(err && err.stack || err); }
  process.stdout.write(`RESULT ${JSON.stringify(out)}\n`);
  app.exit(0);
});
