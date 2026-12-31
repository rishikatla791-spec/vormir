/* Run by file-links.test.js with Electron, which gives it a folder to use and removes that afterwards: answers with links to files, drawn by the chat page's own scripts. */
"use strict";
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs"), path = require("node:path"), { pathToFileURL } = require("node:url");
const STATIC = path.join(__dirname, "..", "..", "static");
const dir = process.argv.at(-1);
app.setPath("userData", path.join(dir, "data"));
const SCRIPTS = ["vendor/marked.min.js", "vendor/purify.min.js", "local-files.js", "md-pipeline.js"];
const ANSWER = [
  "[index.html](file:///C:/Users/me/My%20Site/index.html)", "[line 7](file:///C:/work/a.js#L7)", "[`cs`](file:///C:/C#/a.cs)", "[half](file:///C:/My%20%C3%A9/100%.txt)",
  "[share](file://server/share/x.txt)", "[site](https://example.com/)", "[bad](javascript:alert(1))", "[quote](<file:///C:/a\" onclick=\"x.txt>)",
].join("\n\n");
app.whenReady().then(async () => {
  let out;
  try {
    fs.writeFileSync(path.join(dir, "page.html"), `<!doctype html><meta charset="utf-8">${SCRIPTS.map((s) => `<script src="${pathToFileURL(path.join(STATIC, s))}"></script>`).join("")}<div id="b"></div>`);
    const win = new BrowserWindow({ show: false });
    await win.loadFile(path.join(dir, "page.html"));
    out = await win.webContents.executeJavaScript(`(async () => {
      const b = document.getElementById("b"), asked = [], told = [];
      const draw = () => { b.replaceChildren(mdPipeline.render(${JSON.stringify(ANSWER)})); localFiles.wire(b); return [...b.querySelectorAll("p")].map((p) => p.firstElementChild ? [p.firstElementChild.tagName, p.textContent, p.firstElementChild.title, p.firstElementChild.className] : [null, p.textContent]); };
      const web = draw();
      window.toast = (m) => told.push(m);
      window.vormirDesktop = { files: { show: async (p) => { asked.push(p); return p.includes("a.js") ? "It isn't there any more." : ""; } } };
      const desk = draw();
      for (const x of b.querySelectorAll("button.local-file")) x.click();
      await new Promise((r) => setTimeout(r, 50));
      return { web, desk, asked, told, handlers: b.querySelectorAll("[onclick]").length };
    })()`);
  } catch (err) { out = { error: String(err && err.stack || err) }; }
  console.log(`RESULT ${JSON.stringify(out)}`);
  app.exit(0);
});
