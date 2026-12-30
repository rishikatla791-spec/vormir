/* A whole web task in one call (browser_run): open a page, press, fill, tick and choose by the names on it, wait
   for words, read what came. Each step waits for its own part, so nothing sleeps "to be safe", and no model looks
   between steps. The same matching as on the desktop (desk-match.js): one clear match, or an error with what there is.
 */
"use strict";

const { pressable, field, choice, fit, plain } = require("./desk-match");
const { CLICKS, NAMED, LIST_EDITORS, writeEditor, LIST_FILES, giveFile } = require("./desk-web-parts");
const { Places } = require("./web-place");
const { ready: proxyReady } = require("./web-proxy");
const { goTo } = require("./web-window");
const { LIST_PICTURES, GET_PICTURE, drawFile, SCROLL, WAYS, picturesNote } = require("./web-see");

const MAX_STEPS = 30;
const PART_MS = 8000;                  // how long a part may take to appear
const MAX_WAIT_MS = 30000;
const LOAD_MS = 12000;
const POLL_MS = 60;
const ANSWER_MS = 3000;                // a page that is just leaving never answers
const STARTS_MS = 120;                 // a press that opens a page starts doing so within this
const MAX_PARTS = 1500;
const READ_LIMIT = 6000;
const CODE_LIMIT = 60000;              // longer code is never shown cut, and never written over
const GIVE_MS = 20000;
const FRAMES = 8;                      // frames whose text is read with the page's own
const FRAME_MS = 800;
const FRAME_LIMIT = 20000;
const PICTURE_MS = 12000;
const PICTURE_BYTES = 20 * 1024 * 1024;
const SCROLL_PX = { least: 100, usual: 600, most: 5000 };

// What is on the page, with Windows' names for the kinds, so desk-match.js knows them.
const PARTS = `(() => {
  const roles = { a: "hyperlink", button: "button", summary: "button", select: "combobox", textarea: "edit", option: "listitem" };
  const aria = { button: "button", link: "hyperlink", tab: "tabitem", menuitem: "menuitem", menuitemcheckbox: "menuitem", menuitemradio: "menuitem", checkbox: "checkbox", switch: "checkbox", radio: "radiobutton", option: "listitem", textbox: "edit", searchbox: "edit", combobox: "combobox", treeitem: "treeitem" };
  const inputs = { checkbox: "checkbox", radio: "radiobutton", submit: "button", button: "button", reset: "button", image: "button", file: "button" };
  ${NAMED}
  const elements = [], parts = [], links = new Set(), want = "a[href],button,input,textarea,select,summary,label,[role],[contenteditable=''],[contenteditable=true],h1,h2,h3";
  const look = (root) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) look(el.shadowRoot);
      if (parts.length >= ${MAX_PARTS} || !el.matches(want)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || !el.checkVisibility({ visibilityProperty: true, opacityProperty: false })) continue;
      const tag = el.tagName.toLowerCase(), role = aria[el.getAttribute("role")] || (tag === "input" ? inputs[el.type] || "edit" : roles[tag]) || (el.isContentEditable ? "edit" : "text");
      const part = { id: elements.push(el) - 1, role, name: named(el), bounds: [r.x, r.y, r.width, r.height].map(Math.round) };
      if (el.disabled || el.getAttribute("aria-disabled") === "true") part.disabled = true;
      const on = el.getAttribute("aria-checked") || el.getAttribute("aria-pressed");
      if (tag === "input" && /^(checkbox|radio)$/.test(el.type)) part.checked = el.checked; else if (on) part.checked = on === "true";
      if (role === "edit" && el.type !== "password") part.value = tidy("value" in el ? el.value : el.innerText);
      if (el === el.getRootNode().activeElement) part.focused = true;
      if (tag === "select") part.options = [...el.options].map((o) => tidy(o.text)).slice(0, 300);
      // A picture and its title, both leading to the same page, are one thing.
      if (el.href) { const link = el.href + " " + part.name; if (links.has(link)) continue; links.add(link); }
      parts.push(part);
    }
  };
  look(document);
  ${CLICKS}
  for (const [el, name] of clicks(document, want)) {
    if (parts.length >= ${MAX_PARTS}) break;
    const r = el.getBoundingClientRect();
    parts.push({ id: elements.push(el) - 1, role: "image", name, bounds: [r.x, r.y, r.width, r.height].map(Math.round) });
  }
  globalThis.vxParts = elements;
  return parts;
})()`;
const part = (id, body) => `(() => { const el = (globalThis.vxParts || [])[${Number(id)}]; if (!el || !el.isConnected) return null; el.scrollIntoView({ block: "center", behavior: "instant" }); ${body} })()`;
// Menus and some buttons listen for the press itself, not the click after it. A line of a list may only be the wrapper of
// the words that take the press: it lands on them, as a mouse's would, and goes up from there.
const PRESS = `let on = el; if (!/^(A|BUTTON|INPUT|TEXTAREA|SELECT|SUMMARY|LABEL)$/.test(el.tagName)) for (let words = String(el.innerText || "").trim(), next = el; words && next;) { on = next; next = [...on.children].find((c) => String(c.innerText || "").trim() === words); }
  const at = on.getBoundingClientRect(), o = { bubbles: true, cancelable: true, composed: true, button: 0, clientX: at.x + at.width / 2, clientY: at.y + at.height / 2, pointerType: "mouse", isPrimary: true };
  on.dispatchEvent(new PointerEvent("pointerdown", o)); on.dispatchEvent(new MouseEvent("mousedown", o)); if (el.isConnected && el.focus) el.focus({ preventScroll: true });
  on.dispatchEvent(new PointerEvent("pointerup", o)); on.dispatchEvent(new MouseEvent("mouseup", o)); if (on.click) on.click(); else on.dispatchEvent(new MouseEvent("click", o)); return true;`;
const FOCUS = `el.focus(); if (el.select) el.select(); else { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } return true;`;
// Enter, for a page whose window isn't in front: real keys don't reach it there. What the key would do, the page does:
// its own listeners first, and then, unless they took it, the form is sent.
const ENTER = `if (document.hasFocus()) return false; const o = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
  const go = el.dispatchEvent(new KeyboardEvent("keydown", o)) && el.dispatchEvent(new KeyboardEvent("keypress", o)); el.dispatchEvent(new KeyboardEvent("keyup", o));
  if (go && el.form && el.tagName === "INPUT") el.form.requestSubmit(); return true;`;
/** Press Enter in a box. code: what the page does by itself when its window isn't in front. */
async function pressEnter(wc, code) {
  if (await wc.mainFrame.executeJavaScript(code, true)) return;
  for (const type of ["keyDown", "char", "keyUp"]) wc.sendInputEvent({ type, keyCode: type === "char" ? "\r" : "Enter" });
}
const VALUE = `return String("value" in el ? el.value : el.innerText);`;
const SET = (text) => `if (!("value" in el)) return false; Object.getOwnPropertyDescriptor(el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(text)});
  el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); return true;`;
const PICK = (i) => `el.selectedIndex = ${i}; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); return el.selectedIndex === ${i};`;
const TEXT = `(() => { const all = []; const add = (root) => { for (const el of root.querySelectorAll("*")) if (el.shadowRoot) { all.push([...el.shadowRoot.children].map((c) => c.innerText || "").join("\\n")); add(el.shadowRoot); } };
  add(document); return { url: location.href, title: document.title, text: ((document.body ? document.body.innerText : "") + "\\n" + all.join("\\n")).slice(0, 200000) }; })()`;

// What a page calls itself and its parts is short and on one line, whatever the page would like to say there.
const FRAME_TEXT = "innerWidth > 40 && innerHeight > 20 && document.body ? document.body.innerText : ''";
const lines = (t) => { const n = String(t).replace(/\n$/, "").split("\n").length; return `${n} line${n === 1 ? "" : "s"}`; };
const brief = (s) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > 80 ? `${t.slice(0, 80)}\u2026` : t; };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => String(a).replace(/\s+/g, " ").trim() === String(b).replace(/\s+/g, " ").trim();

class PageSteps {
  /** browser: the BrowserConnector, for its page (ensureView), address rule (address) and history. */
  constructor(browser) { this.browser = browser; this.places = new Places(this); }

  get page() { return this.browser.ensureView().webContents; }

  /** Runs in the page. Null when the page was leaving and never answered. (Through the frame: the page's own
      executeJavaScript holds everything back until the last picture has loaded.) */
  async _ask(code, ms = ANSWER_MS) {
    const answer = this.page.mainFrame.executeJavaScript(code, true);
    return Promise.race([answer, pause(ms).then(() => null)]);
  }

  /** The page's words, and those its frames show: a result or a form is often in one. */
  async _text() {
    const page = await this._ask(TEXT);
    if (!page) return null;
    const frames = this.page.mainFrame.framesInSubtree.slice(1, FRAMES + 1);
    // A frame that is leaving, or never answers, has nothing to say.
    const said = await Promise.all(frames.map((f) => Promise.race([f.executeJavaScript(FRAME_TEXT).catch(() => ""), pause(FRAME_MS).then(() => "")])));
    const shown = said.map((t) => String(t || "").trim().slice(0, FRAME_LIMIT)).filter(Boolean);
    return { ...page, own: page.text, text: [page.text, ...shown.map((t) => `[In a frame of the page:]\n${t}`)].join("\n") };
  }

  /** look() again until it finds something, at most ms; its last error says what was missing. */
  async _until(look, ms, signal) {
    const end = Date.now() + Math.max(0, Math.min(Number.isFinite(ms) ? ms : PART_MS, MAX_WAIT_MS));
    for (;;) {
      if (signal && signal.aborted) throw new Error("The user stopped this.");
      let why = null;
      try { const found = await look(); if (found) return found; } catch (err) { if (err.many && !err.vague) throw err; why = err; }
      if (Date.now() >= end) throw why || new Error("The page didn't answer.");
      await pause(POLL_MS);
    }
  }

  parts() { return this._ask(PARTS); }

  _find(pick, want, s, signal) {
    return this._until(async () => { const parts = await this._ask(PARTS); return parts && pick(parts, want); }, s.wait, signal);
  }

  /** A press may have opened a page: what is asked next is about that one, not the one that is leaving. */
  async _settle() {
    const wc = this.page;
    await pause(STARTS_MS);
    for (const end = Date.now() + LOAD_MS; wc.isLoadingMainFrame() && !this.ready && Date.now() < end;) await pause(POLL_MS);
  }

  async _act(wc, act) {
    this.ready = false;
    const ready = () => { this.ready = true; };
    wc.once("dom-ready", ready);
    try { const r = await act(); await this._settle(); return r; } finally { wc.removeListener("dom-ready", ready); }
  }

  async open({ url }) {
    const address = this.browser.address(url), wc = this.page;
    if (!this.browser.attached) this.browser.onOpenRequest();
    await proxyReady(wc.session);
    // Ready to use long before the last picture has loaded. What the page that is leaving still says (it was loading
    // too, or has only just finished) counts for nothing: the next step would be done on that one.
    let there = false, ready;
    const arrive = () => { there = true; }, usable = new Promise((ok) => { ready = () => { if (there) ok(); }; });
    wc.on("did-navigate", arrive); wc.on("did-navigate-in-page", arrive); wc.on("dom-ready", ready);
    const end = Date.now() + LOAD_MS;
    const loaded = goTo(wc, address).then(() => null, (err) => err).then(async (err) => {
      while (!there && wc.isLoadingMainFrame() && Date.now() < end) await pause(POLL_MS);
      if (err && !there && !/ERR_ABORTED/.test(String(err.message))) throw err;
    });
    loaded.catch(() => {});            // told below, or after the page was already usable
    try { await Promise.race([loaded, usable, pause(LOAD_MS).then(() => { throw new Error(`${new URL(address).host} took too long to answer.`); })]); }
    finally { wc.removeListener("did-navigate", arrive); wc.removeListener("did-navigate-in-page", arrive); wc.removeListener("dom-ready", ready); }
    return `Opened ${wc.getURL()}`;
  }

  async click(s, signal) {
    if (s.x != null || s.y != null) return this.places.click(s);
    const wc = this.page, find = () => this._find(pressable, { name: s.name, role: s.role }, s, signal);
    let it = await find();
    // Looking at the page for this counts its parts anew, so the part is found again.
    const done = await this.browser.allowed({ kind: "press", label: it.name, role: it.role });
    if (done) it = await find();
    if (!await this._act(wc, () => this._ask(part(it.id, PRESS)))) throw new Error(`"${it.name}" went away before it could be pressed.`);
    if (done) done();
    return `Pressed "${it.name}"`;
  }

  drag(s) { return this.places.drag(s); }

  /** A picture of the page as it is now, sent back with the result. Places for click and drag are the ones in it. */
  async look(s, signal) {
    for (const end = Date.now() + Math.min(Math.max(0, Number(s.wait) || 0), MAX_WAIT_MS); Date.now() < end;) {
      if (signal && signal.aborted) throw new Error("The user stopped this.");
      await pause(Math.min(POLL_MS, end - Date.now()));
    }
    this.pictures.push(await this.browser.screenshot());
    const { width, height } = this.places.shot || {};
    return `Took a picture${width ? `, the page is its top left ${width} by ${height}` : ""}`;
  }

  /** The pictures on the page and in its frames, the largest first: { frame, i, name, width, height, seen }. */
  async _pictures() {
    const frames = this.page.mainFrame.framesInSubtree.slice(0, FRAMES + 1);
    const all = await Promise.all(frames.map((frame) => Promise.race([frame.executeJavaScript(LIST_PICTURES).catch(() => []), pause(FRAME_MS).then(() => [])]).then((list) => (list || []).map((p) => ({ ...p, frame })))));
    return all.flat().sort((a, b) => b.width * b.height - a.width * a.height);
  }

  /** One picture of the page whole, in its own size, however little of it the page shows. */
  async showPicture(s, signal) {
    const it = await this._until(async () => {
      const all = await this._pictures(), fits = s.name ? all.filter((p) => fit(p.name, s.name)) : all;
      if (fits.length) return fits[0];
      throw new Error(all.length ? `No picture here is called "${s.name}". There is ${all.slice(0, 6).map((p) => `"${p.name || "no name"}" (${p.width} by ${p.height})`).join(", ")}.` : "There is no picture on this page, or it is drawn another way. Use look.");
    }, s.wait, signal);
    const inTime = (what) => Promise.race([what, pause(PICTURE_MS).then(() => { throw new Error("The picture didn't load in time."); })]);
    let got = await inTime(it.frame.executeJavaScript(GET_PICTURE(it.i)));
    if (got && !got.png) {
      if (!/^https?:/i.test(got.src)) throw new Error("The page doesn't let that picture be read. Use look.");
      const file = await inTime(this.page.session.fetch(got.src)), bytes = Buffer.from(await inTime(file.arrayBuffer()));
      if (!file.ok || bytes.length > PICTURE_BYTES) throw new Error("That picture couldn't be loaded by itself. Use look.");
      got = await inTime(drawFile(bytes, String(file.headers.get("content-type") || ""))).catch(() => { throw new Error("That picture couldn't be read by itself. Use look."); });
    }
    if (!got) throw new Error("The picture went away before it could be taken.");
    this.pictures.push(got.png);
    return `Took the page's own picture${it.name ? ` "${brief(it.name)}"` : ""} whole, ${got.width} by ${got.height}. Places for click are never in this one`;
  }

  async fill(s, signal) {
    const text = String(s.text == null ? "" : s.text), wc = this.page;
    const it = await this._find(field, { name: s.name }, s, signal);
    if (it.options) return this.choose({ ...s, option: text }, signal);
    if (!await this._ask(part(it.id, FOCUS))) throw new Error("The box went away before it could be filled.");
    if (text) await wc.insertText(text); else await this._ask(part(it.id, SET("")));
    const shows = async () => same(await this._ask(part(it.id, VALUE)), text);
    // A box that rewrites keys as they come gets its value whole instead.
    if (!await shows()) { await this._ask(part(it.id, SET(text))); if (!await shows()) throw new Error(`"${it.name || "The box"}" doesn't show the text that was written. Read the page.`); }
    if (s.submit) {
      const done = await this.browser.allowed({ kind: "key", keys: "enter", label: it.name, role: it.role });
      await this._act(wc, () => pressEnter(wc, part(it.id, ENTER)));
      if (done) done();
    }
    return `Wrote "${text.slice(0, 60)}" in "${it.name || "the box"}"${s.submit ? " and pressed Enter" : ""}`;
  }

  async check(s, signal) {
    const on = s.on !== false && !/^(?:off|false|no)$/i.test(String(s.on)), wc = this.page;
    const it = await this._find(choice, { name: s.name }, s, signal);
    if (it.checked === on) return `"${it.name}" was already ${on ? "on" : "off"}`;
    await this.browser.allowed({ kind: "press", label: it.name, role: it.role });
    await this._act(wc, () => this._ask(part(it.id, PRESS)));
    const now = await this._find(choice, { name: s.name }, { wait: 1500 }, signal);
    if (now.checked !== on) throw new Error(`"${it.name}" was pressed, but the page doesn't say it is ${on ? "on" : "off"}.`);
    return `"${it.name}" is now ${on ? "on" : "off"}`;
  }

  async choose(s, signal) {
    const lists = (parts) => parts.filter((p) => p.options), wc = this.page;
    const it = await this._find((parts, want) => field(lists(parts), want), { name: s.name }, s, signal);
    const fits = it.options.map((o, i) => [i, fit(o, s.option)]).filter(([, f]) => f), best = Math.max(0, ...fits.map(([, f]) => f)), hits = fits.filter(([, f]) => f === best);
    if (hits.length !== 1) throw new Error(`${hits.length ? `${hits.length} options fit` : "No option fits"} "${s.option}" in "${it.name}". It has: ${it.options.slice(0, 20).join(", ")}.`);
    if (!await this._act(wc, () => this._ask(part(it.id, PICK(hits[0][0]))))) throw new Error(`"${it.name}" didn't take "${it.options[hits[0][0]]}".`);
    return `Chose "${it.options[hits[0][0]]}" in "${it.name}"`;
  }

  async expect(s, signal) {
    if (!s.text && !s.url) throw new Error("Give text or url to wait for.");
    // Where the words were counts: a frame may be somebody else's.
    let inFrame = false;
    await this._until(async () => {
      const page = await this._text();
      if (!page) return false;
      const says = (text) => ` ${plain(`${page.title} ${text}`)} `.includes(` ${plain(s.text)} `), own = !s.text || says(page.own);
      const there = (own || says(page.text)) && (!s.url || page.url.toLowerCase().includes(String(s.url).toLowerCase()));
      inFrame = there && !own;
      if (there !== !!s.gone) return true;
      throw new Error(s.gone ? `"${s.text || s.url}" is still there.` : `"${s.text || s.url}" didn't appear. The page is ${page.url}, "${brief(page.title)}".`);
    }, s.wait, signal);
    return s.gone ? `"${s.text || s.url}" is gone` : `It shows "${s.text || s.url}"${inFrame ? ", in a frame of the page" : ""}`;
  }

  /** The text around some words, or the top of the page. */
  async read(s, signal) {
    const page = await this._until(() => this._text(), s.wait, signal);
    const text = page.text.replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim(), at = s.find ? text.toLowerCase().indexOf(String(s.find).toLowerCase()) : 0;
    if (at < 0) throw new Error(`"${s.find}" isn't on the page.`);
    const from = Math.max(0, at - 200);
    const note = picturesNote(await this._pictures().catch(() => []));
    return `${brief(page.title)} (${page.url})\n${text.slice(from, from + READ_LIMIT)}${note ? `\n${note}` : ""}`;
  }

  /** A code editor: its whole text, read, or written and read back. has: words it must hold first, so that a file that
      isn't open yet is never written over. */
  async code(s, signal) {
    const write = s.text != null, text = String(write ? s.text : "").replace(/\r\n/g, "\n"), same = (a) => String(a).replace(/\r\n/g, "\n") === text;
    const it = await this._until(async () => {
      const all = await this._ask(LIST_EDITORS);
      if (!all) return null;
      const free = all.filter((e) => !write || !e.locked), fits = s.name ? all.filter((e) => fit(e.name, s.name)) : free.length ? free : all;
      if (!fits.length) throw new Error(all.length ? `No code editor is called "${s.name}". There is ${all.map((e) => `"${e.name || "no name"}"`).join(", ")}.` : "There is no code editor on this page that can be read. For a plain box, use fill.");
      if (fits.length > 1) throw Object.assign(new Error(`Which code editor? There is ${fits.map((e) => `"${e.name || "no name"}"`).join(", ")}. Give its name.`), { many: true });
      if (s.has && !fits[0].text.includes(String(s.has))) throw new Error(`The editor doesn't hold "${brief(s.has)}", so another file may be open in it. It begins: ${brief(fits[0].text)}`);
      return fits[0];
    }, s.wait, signal);
    if (it.text.length > CODE_LIMIT) throw new Error(`That file is ${it.text.length} characters long, too long to read or write whole here. Tell the user.`);
    if (!write) return `The editor${it.name ? ` (${brief(it.name)})` : ""} holds ${lines(it.text)}:\n${it.text}`;
    if (it.locked) throw new Error(`"${it.name}" can't be written in: the page has locked it.`);
    const now = await this._ask(writeEditor(it.i, it.text, text));
    if (now === null) throw new Error("The editor changed while it was written in. Read it with code, and try again.");
    if (!same(now)) throw new Error("The editor doesn't show the text that was written. Read it with code.");
    return `Wrote ${lines(text)} in the editor, in place of ${lines(it.text)}, and read them back`;
  }

  /** A file of this PC, given to the page. The user is asked first (fileToGive, desk-upload.js). */
  async upload(s, signal) {
    if (!s.file) throw new Error("Give file: which file of this PC, like Downloads\\photo.jpg.");
    const wc = this.page;
    const at = await this._until(async () => {
      const all = await this._ask(LIST_FILES);
      if (!all) return null;
      if (!all.length) throw new Error("There is no place for a file on this page. If a button opens one, press it first.");
      const fits = s.name ? all.filter((e) => fit(e.name, s.name)) : all;
      if (fits.length !== 1 && all.length > 1) throw Object.assign(new Error(`Which place for a file? There is ${all.map((e) => `"${e.name || e.accept || "no name"}"`).join(", ")}. Give its name.`), { many: true });
      return fits[0] || all[0];
    }, s.wait, signal);
    const host = new URL(wc.getURL()).host, file = await this.browser.fileToGive(String(s.file), host);
    const given = await this._act(wc, () => this._ask(giveFile(at.i, host, file), GIVE_MS));
    if (given === null) throw new Error("The page didn't answer, so it isn't sure whether it has the file. Look before you try again.");
    if (!given) throw new Error("The page changed before the file could be given to it. Nothing was uploaded.");
    return `Gave "${file.name}" to ${host}. Expect its name, or what the page says when it has it`;
  }

  /** A page can't look into a frame of another site: that one is asked by itself. */
  async _scrollIn(frame, way, px, at) {
    const went = await Promise.race([frame.executeJavaScript(SCROLL(way, px, at)), pause(ANSWER_MS).then(() => null)]);
    if (went && went.path) { const inner = went.path.reduce((f, i) => f && f.frames[i], frame), there = inner ? await this._scrollIn(inner, way, px, went.at) : null;
      // As a wheel does: what the frame can't, the page around it may.
      return there && !there.none ? there : Promise.race([frame.executeJavaScript(SCROLL(way, px, at, true)), pause(ANSWER_MS).then(() => null)]);
    }
    if (at || !went || !went.none || frame !== this.page.mainFrame) return went;
    for (const f of frame.framesInSubtree.slice(1, FRAMES + 1)) { const there = await this._scrollIn(f, way, px, null).catch(() => null); if (there && !there.none) return there; }
    return went;
  }

  /** The page, or the box at x, y in the last picture. Says how far it really went. */
  async scroll(s) {
    const way = String(s.direction || "down").toLowerCase();
    if (!Object.hasOwn(WAYS, way)) throw new Error(`direction is one of ${Object.keys(WAYS).join(", ")}.`);
    const px = Math.max(SCROLL_PX.least, Math.min(Number(s.amount) || SCROLL_PX.usual, SCROLL_PX.most));
    const at = s.x != null || s.y != null ? await this.places.near(s.x, s.y) : null;
    const went = await this._scrollIn(this.page.mainFrame, way, px, at);
    if (!went) throw new Error("The page didn't answer.");
    return went.none ? `Didn't scroll: nothing ${at ? "there" : "on this page"} goes further ${way}` : `Scrolled ${way} by ${went.by}, now at ${went.now} of ${went.most}`;
  }
  async back() { const wc = this.page; await this._act(wc, async () => { const nav = wc.navigationHistory; if (!nav.canGoBack()) throw new Error("There is no page to go back to."); nav.goBack(); }); return "Went back"; }

  /** steps: [{ do, ... }] in order, stopping at the first that fails. -> { done, failed, read } */
  async run({ steps = [], read_after: readAfter = true } = {}, signal) {
    if (!Array.isArray(steps) || !steps.length) throw new Error('Give steps: a list like [{"do": "open", "url": "github.com"}, {"do": "click", "name": "Sign in"}].');
    if (steps.length > MAX_STEPS) throw new Error(`At most ${MAX_STEPS} steps at a time.`);
    const can = { open: this.open, click: this.click, press: this.click, drag: this.drag, look: this.look, picture: this.showPicture, fill: this.fill, check: this.check, choose: this.choose, expect: this.expect, code: this.code, upload: this.upload, read: this.read, scroll: this.scroll, back: this.back };
    const done = [];
    let failed = null;
    this.pictures = [];
    for (const [i, raw] of steps.entries()) {
      const s = raw && typeof raw === "object" ? raw : {};
      try {
        if (signal && signal.aborted) throw new Error("The user stopped this.");
        if (!Object.hasOwn(can, s.do)) throw new Error(`do is one of ${Object.keys(can).join(", ")}.`);
        done.push(`${i + 1}. ${await can[s.do].call(this, s, signal)}`);
      } catch (err) { failed = `Step ${i + 1} (${s.do || "?"}) failed: ${err.message}`; break; }
    }
    const last = steps[steps.length - 1] || {};
    let read = null;
    if (!(signal && signal.aborted) && (failed || (readAfter && !["read", "look", "picture"].includes(last.do)))) read = await this.read({ wait: 2000 }, signal).catch((err) => `Couldn't read the page: ${err.message}`);
    return { done, failed, read, pictures: this.pictures };
  }
}

module.exports = { PageSteps, ENTER, pressEnter };
