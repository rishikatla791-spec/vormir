/* What a web page has besides its plain buttons and boxes, for browse-steps.js. All of it is code run in the page:

   CLICKS   things that are pressed but are no real button: a drawing that is the Save icon, a list line that is a file
   EDITORS  code editors (Monaco, CodeMirror 5 and 6, Ace), which keep their text to themselves. Typing into one gets
            its own indents and closing brackets added on top, so the text is set whole and read back instead
   FILES    the places a page takes a file, mostly hidden behind a nicer button */
"use strict";

const MAX_CLICKS = 200;
const CLICK_TEXT = 80;                 // longer than this it is a whole card, not a button
const KINDS = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp", pdf: "application/pdf", txt: "text/plain", md: "text/markdown", csv: "text/csv",
  html: "text/html", css: "text/css", js: "text/javascript", json: "application/json", zip: "application/zip", mp3: "audio/mpeg", wav: "audio/wav", mp4: "video/mp4", doc: "application/msword", xls: "application/vnd.ms-excel", ppt: "application/vnd.ms-powerpoint",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation" };
const kindOf = (name) => { const ext = String(name).split(".").pop().toLowerCase(); return Object.hasOwn(KINDS, ext) ? KINDS[ext] : "application/octet-stream"; };

/** What a part of a page is called, by what names it for everyone: its label first, then its own words. */
const NAMED = `const tidy = (s) => String(s || "").trim().replace(/\\s+/g, " ").slice(0, 100);
  const named = (el) => {
    const by = (el.getAttribute("aria-labelledby") || "").split(/\\s+/).filter(Boolean).map((id) => { const n = el.getRootNode().getElementById ? el.getRootNode().getElementById(id) : null; return n ? n.textContent : ""; }).join(" ");
    const own = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) ? (el.type === "submit" || el.type === "button" ? el.value : "") : el.isContentEditable ? "" : el.innerText;
    const img = el.querySelector && el.querySelector("img[alt],svg title");
    return tidy(el.getAttribute("aria-label")) || tidy(by) || tidy(el.labels && el.labels[0] && el.labels[0].innerText) || tidy(own) || tidy(el.getAttribute("placeholder")) || tidy(el.getAttribute("title")) || tidy(img && (img.getAttribute("alt") || img.textContent)) || tidy(el.getAttribute("name"));
  };`;

/** classWord(els): what a drawing without words is for, by what its class says. */
const CLASS_WORD = `const classWord = (els) => {
  // What can't be taken back comes first: "save-and-send" is a Send, and is asked about as one.
  const words = ["send", "submit", "pay", "buy", "delete", "remove", "trash", "publish", "post", "share", "save", "upload", "download", "close", "edit", "copy", "search", "settings", "refresh", "menu", "play", "run", "add", "new", "back", "next"];
  const marks = els.map((e) => (e.getAttribute("class") || "") + " " + (e.id || "") + " " + (e.getAttribute("data-icon") || "")).join(" ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/);
  const word = words.find((w) => marks.some((m) => m === w)) || words.find((w) => w.length > 3 && marks.some((m) => m.startsWith(w)));
  return !word ? "" : word === "trash" ? "Delete" : word[0].toUpperCase() + word.slice(1);
};`;

/** clicks(root, taken): elements with a hand cursor of their own. One without words is called by what its class says. */
const CLICKS = `${CLASS_WORD}
const clicks = (root, taken) => {
  const found = [];
  for (const el of root.querySelectorAll("*")) {
    if (found.length >= ${MAX_CLICKS}) break;
    if (el.matches(taken) || el.closest(taken) || getComputedStyle(el).cursor !== "pointer") continue;
    const up = el.parentElement;
    if (up && getComputedStyle(up).cursor === "pointer" && !up.querySelector(taken)) continue;
    if (el.querySelector(taken)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || !el.checkVisibility({ visibilityProperty: true })) continue;
    const said = String(el.getAttribute("aria-label") || el.innerText || el.getAttribute("title") || "").trim().replace(/\\s+/g, " ");
    if (said.length > ${CLICK_TEXT}) continue;
    const word = said ? "" : classWord([el, ...el.querySelectorAll("*")].slice(0, 6));
    if (said || word) found.push([el, said || word]);
  }
  return found;
};`;

/** Every code editor that is on the page, with how to read and write it. */
const EDITORS = `const editors = (() => {
  const out = [], shown = (el) => { const r = el && el.getBoundingClientRect(); return !!r && r.width > 20 && r.height > 10; };
  const label = (el) => (el.getAttribute("aria-label") || el.id || "").trim();
  const m = globalThis.monaco && globalThis.monaco.editor;
  for (const e of (m && m.getEditors ? m.getEditors() : [])) {
    const el = e.getDomNode && e.getDomNode(), model = e.getModel && e.getModel();
    if (!shown(el) || !model || !model.getFullModelRange) continue;
    out.push({ name: [label(el), model.getLanguageId ? model.getLanguageId() : "", model.uri ? String(model.uri.path).split("/").pop() : ""].filter(Boolean).join(" "), locked: !!e.getOption(m.EditorOption.readOnly), get: () => e.getValue(),
      set: (t) => { e.pushUndoStop(); e.executeEdits("vormir", [{ range: model.getFullModelRange(), text: t }]); e.pushUndoStop(); } });
  }
  for (const el of document.querySelectorAll(".cm-editor")) {
    const c = el.querySelector(".cm-content"), v = c && ((c.cmView && c.cmView.view) || (c.cmTile && c.cmTile.view));
    if (v && shown(el)) out.push({ name: label(el) || label(c), locked: !!v.state.readOnly, get: () => v.state.doc.toString(), set: (t) => v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t } }) });
  }
  for (const el of document.querySelectorAll(".CodeMirror")) if (el.CodeMirror && shown(el)) out.push({ name: label(el), locked: !!el.CodeMirror.getOption("readOnly"), get: () => el.CodeMirror.getValue(), set: (t) => el.CodeMirror.setValue(t) });
  for (const el of document.querySelectorAll(".ace_editor")) { const e = el.env && el.env.editor; if (e && shown(el)) out.push({ name: label(el), locked: !!e.getReadOnly(), get: () => e.getValue(), set: (t) => e.setValue(t, -1) }); }
  return out;
})();`;
const LIST_EDITORS = `(() => { ${EDITORS} return editors.map((e, i) => ({ i, name: e.name, locked: e.locked, text: String(e.get()) })); })()`;
/** Only when it still holds what was read: another file may have opened in it since. */
const writeEditor = (i, was, text) => `(() => { ${EDITORS} const e = editors[${Number(i)}]; if (!e || String(e.get()) !== ${JSON.stringify(was)}) return null; e.set(${JSON.stringify(text)}); return String(e.get()); })()`;

const FILES = `const places = (() => { const out = [], look = (root) => { for (const el of root.querySelectorAll("*")) { if (el.shadowRoot) look(el.shadowRoot); if (el.tagName === "INPUT" && el.type === "file" && !el.disabled) out.push(el); } }; look(document); return out; })();`;
const LIST_FILES = `(() => { ${FILES} globalThis.vxFiles = places; return places.map((el, i) => ({ i, name: [el.getAttribute("aria-label"), el.labels && el.labels[0] && el.labels[0].innerText, el.title, el.name, el.id].filter(Boolean).join(" ").trim().slice(0, 80), accept: el.accept })); })()`;
/** The file goes only to the site it was allowed for: the page may have moved on meanwhile. */
const giveFile = (i, host, file) => `(() => { const el = (globalThis.vxFiles || [])[${Number(i)}]; if (location.host !== ${JSON.stringify(host)} || !el || !el.isConnected) return false;
  const bytes = Uint8Array.from(atob(${JSON.stringify(file.data)}), (c) => c.charCodeAt(0)), all = new DataTransfer(); all.items.add(new File([bytes], ${JSON.stringify(file.name)}, { type: ${JSON.stringify(file.type)} }));
  el.files = all.files; el.dispatchEvent(new Event("input", { bubbles: true, composed: true })); el.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`;

module.exports = { CLASS_WORD, NAMED, CLICKS, LIST_EDITORS, writeEditor, LIST_FILES, giveFile, kindOf };
