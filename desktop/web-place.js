/* A place on a page of Vormir's browser, for what has no name to press: a square of a chessboard, a spot on a map, a
   drawing. Helios gives places as they are in the last picture of the page (browser_screenshot, or the step look).

   What is really there, once the pointer is on it, goes through the same question as a press by name (desk-consent.js):
   a place is no way round it. A drag is a press too. A frame of another site can't be looked into, so nothing in it is pressed: that is where
   sites put payments and "I'm not a robot", which are the user's.
   The page gets real mouse events of its own. The user's mouse isn't moved, and Desktop needn't be on. */
"use strict";

const { CLASS_WORD, NAMED } = require("./desk-web-parts");
const { engine } = require("./desk-web-room");

const DRAG_STEPS = 12;
const DRAG_STEP_MS = 16;
const HOLD_MS = 60;                    // some pages take a drag only after the button was down for a moment
const HOVER_MS = 120;                  // a row shows its buttons once the pointer is on it
const HOVER_WAIT_MS = 3000;            // a busy page notices the pointer late
const POLL_MS = 40;
const LEAST_DRAG = 12;                 // less is a click, and is asked about as one
const DOUBLE = 2;
const SETTLES_PX = 2;

/** Which page the picture is of, and which part of it is in sight. */
const VIEW = "({ url: location.href, w: innerWidth, h: innerHeight, sx: Math.round(scrollX), sy: Math.round(scrollY) })";
/** The same as a picture is taken, and how far every list in the page is scrolled then. */
const SEE = `(() => { const was = globalThis.vxScrolled = new WeakMap();
  const look = (root) => { for (const el of root.querySelectorAll("*")) { if (el.scrollTop || el.scrollLeft) was.set(el, [el.scrollTop, el.scrollLeft]); if (el.shadowRoot) look(el.shadowRoot); if (el.tagName === "IFRAME") { let doc = null; try { doc = el.contentDocument; } catch (err) { /* another site's */ } if (doc) look(doc); } } };
  look(document); return ${VIEW}; })()`;

/** What is at a place: things, innermost first: { name, role } of everything there that may take the press, up to the
    button or link it belongs to. blocked: why nothing there may be pressed. */
const HIT = (x, y) => `(() => {
  const want = "a[href],button,input,textarea,select,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=checkbox],[role=switch],[role=radio],[role=option],[role=treeitem],[contenteditable=''],[contenteditable=true]";
  ${NAMED}
  ${CLASS_WORD}
  let el = null, doc = document, x = ${x}, y = ${y};
  const frames = [];                   // the page's own frames on the way there
  for (;;) {
    const next = doc.elementFromPoint(x, y);
    if (!next || next === el) break;
    el = next;
    if (el.shadowRoot) { doc = el.shadowRoot; continue; }
    if (!/^(IFRAME|FRAME|OBJECT|EMBED)$/.test(el.tagName)) break;
    let inner = null; try { inner = el.contentDocument; } catch (err) { /* another site's */ }
    if (!inner) return { blocked: "frame" };
    frames.push(el);
    const r = el.getBoundingClientRect(); x -= r.x + el.clientLeft; y -= r.y + el.clientTop; doc = inner;
  }
  if (!el) return null;
  globalThis.vxAt = el;
  const upFrom = (e) => { const out = []; for (; e && out.length < 60; e = e.parentElement || (e.getRootNode().host || null)) out.push(e); return out; };
  const chain = upFrom(el), around = [chain, ...frames.map(upFrom)].flat();
  if (around.some((e) => e.matches("[data-sitekey],.g-recaptcha,.h-captcha,.cf-turnstile"))) return { blocked: "robot" };
  const was = globalThis.vxScrolled;
  // A pixel or so is not another place: some boxes settle a little after they were scrolled.
  const gone = was && around.find((e) => { const [top, left] = was.get(e) || [0, 0]; return e !== document.documentElement && e !== document.body && Math.max(Math.abs(e.scrollTop - top), Math.abs(e.scrollLeft - left)) > ${SETTLES_PX}; });
  if (gone) return { blocked: "scrolled", why: "from " + (was.get(gone) || [0, 0]).map(Math.round).join(", ") + " to " + [gone.scrollTop, gone.scrollLeft].map(Math.round).join(", ") };
  const roles = { A: "hyperlink", BUTTON: "button", SUMMARY: "button", TEXTAREA: "edit", SELECT: "combobox" }, things = [];
  const add = (name, role) => { if (!things.some((t) => t.name === name && t.role === role)) things.push({ name, role }); };
  for (const e of chain) {
    if (e.matches(want)) {
      const type = e.tagName !== "INPUT" ? "" : /^(submit|button|reset|image)$/.test(e.type) ? "button" : /^(checkbox|radio)$/.test(e.type) ? "checkbox" : "edit";
      const role = type || roles[e.tagName] || (e.isContentEditable ? "edit" : "button"), name = named(e) || classWord([e, ...e.querySelectorAll("*")].slice(0, 6));
      if (!name && role === "button") return { blocked: "nameless" };
      add(name, role);
      break;
    }
    // Not a real button, but what it calls itself, or looks like, counts as one: it may be what takes the press.
    const said = tidy(e.getAttribute("aria-label")) || (e.getAttribute("aria-labelledby") && named(e)) || tidy(e.getAttribute("title")), words = tidy(e.innerText || (e.closest("svg") ? "" : e.textContent));
    const pointer = getComputedStyle(e).cursor === "pointer";
    if (said) add(said, "button");
    else if (words && words.length <= 80 && (pointer || !e.children.length)) add(words, pointer ? "button" : "image");
    else if (!words) { const by = classWord([e]); if (by) add(by, "button"); }
  }
  if (!things.length) add("", el.tagName === "CANVAS" ? "canvas" : "image");
  return { things };
})()`;

// The engine sees what the page's own code can't: a part that is closed to it, with a frame or a button inside.
const CLOSED = `function () { for (let r = this.getRootNode(); r.host; r = r.host.getRootNode()) if (r.mode === "closed") return true; return false; }`;
async function closed(wc, p) {
  return engine(wc, async (send) => {
    await send("DOM.enable");
    try {
      // Asked in the page's own pixels from the top of the whole page, whatever the zoom.
      const { cssVisualViewport: { pageX, pageY } } = await send("Page.getLayoutMetrics");
      const { backendNodeId } = await send("DOM.getNodeForLocation", { x: Math.round(p.x + pageX), y: Math.round(p.y + pageY) });
      const { object } = await send("DOM.resolveNode", { backendNodeId });
      return (await send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: CLOSED, returnByValue: true })).result.value !== false;
    } finally { await send("DOM.disable").catch(() => {}); }
  });
}

/** Notes when the pointer's next move has reached the page, or the frame it is in. */
const MOVED = `(() => { const view = (globalThis.vxAt && vxAt.ownerDocument.defaultView) || window; globalThis.vxMoved = false;
  for (const type of ["pointermove", "mousemove"]) view.addEventListener(type, () => { globalThis.vxMoved = true; }, { capture: true, once: true }); return true; })()`;

/** Something a page lets be dragged the browser's own way: its events are made here, as that way needs the real mouse.
    CARRY picks it up and holds it over the other place; LAY drops it there, or lets go of it. */
const CARRY = (a, b) => `(async () => {
  const from = document.elementFromPoint(${a.x}, ${a.y}), it = from && from.closest("[draggable=true]");
  if (!it) return false;
  const data = new DataTransfer(), pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const tell = (el, type, p) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: data, clientX: p.x, clientY: p.y }));
  if (!tell(it, "dragstart", ${JSON.stringify(a)})) return false;
  await pause(30);
  const to = document.elementFromPoint(${b.x}, ${b.y}) || document.body, p = ${JSON.stringify(b)};
  tell(to, "dragenter", p); const takes = !tell(to, "dragover", p);
  globalThis.vxCarried = (drop) => { if (drop && takes) tell(to, "drop", p); tell(it, "dragend", p); };
  return takes ? "held" : "refused";
})()`;
const LAY = (drop) => `globalThis.vxCarried(${drop}); delete globalThis.vxCarried; true`;
/** What a thing held over a place would be dropped on, also what lies under it: a bin may show itself only then. */
const UNDER = (x, y) => `(() => { ${CLASS_WORD}
  return document.elementsFromPoint(${x}, ${y}).slice(0, 12).map((e) => { const words = String(e.innerText || "").trim(); return e.getAttribute("aria-label") || e.getAttribute("title") || (words.length <= 40 ? words : "") || (words ? "" : classWord([e])); }).filter(Boolean).join(" ").slice(0, 400);
})()`;
// The user's real mouse isn't down, so a drag the browser begins by itself would never end.
const NO_CARRY = "globalThis.vxNoDrag = (e) => e.preventDefault(); addEventListener('dragstart', vxNoDrag, true); true";
const CARRY_AGAIN = "removeEventListener('dragstart', globalThis.vxNoDrag, true); true";

const BLOCKED = {
  frame: "That place is in a frame of another site, which can't be looked into, so nothing was pressed. If a name fits, use click with name; otherwise tell the user what to press there.",
  closed: "The page keeps what is at that place to itself, so it isn't known what a press would do, and nothing was pressed. Tell the user what to press there.",
  nameless: "That is a button that doesn't say what it does, so nothing was pressed. If another part with a name does the same, use that; otherwise ask the user to press it.",
  scrolled: "The part of the page at that place was scrolled since the last picture. Take a new one and give the place in it.",
  robot: "That is a check for robots, so nothing was pressed: it is the user's to do. Tell them.",
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

class Places {
  /** steps: PageSteps, for its page and its browser. */
  constructor(steps) { this.steps = steps; this.shot = null; }

  /** A picture was taken: size is the picture's. view: VIEW, asked just before it. */
  seen(wc, view, size) { this.shot = view && size.width ? { ...view, wc, width: size.width, height: size.height } : null; }

  /** A place in the last picture -> the same one on the page, if the page still stands as it did then. */
  async _on(x, y, { scrolled = false } = {}) {
    const { shot } = this, wc = this.steps.page, look = "Take a new one (browser_screenshot, or the step look) and give the place in it.";
    const px = Number(x), py = Number(y);
    if (x == null || y == null || x === "" || y === "" || !Number.isFinite(px) || !Number.isFinite(py)) throw new Error("Give x and y: the place in the last picture of the page.");
    if (!shot || shot.wc !== wc) throw new Error(`There is no picture of this page yet. ${look}`);
    const now = await this.steps._ask(VIEW);
    if (!now) throw new Error("The page didn't answer.");
    if (["url", "w", "h", ...(scrolled ? [] : ["sx", "sy"])].some((k) => now[k] !== shot[k])) { this.shot = null; throw new Error(`The page has changed, was scrolled or has another size since the last picture. ${look}`); }
    if (px < 0 || py < 0 || px >= shot.width || py >= shot.height) throw new Error(`That is outside the picture of the page, which is its top left ${shot.width} by ${shot.height}.`);
    return { x: Math.round((px * shot.w) / shot.width), y: Math.round((py * shot.h) / shot.height) };
  }

  /** Where to scroll: only roughly a place, so the page may have been scrolled since. */
  near(x, y) { return this._on(x, y, { scrolled: true }); }

  async _hit(p) {
    const it = await this.steps._ask(HIT(p.x, p.y));
    if (!it) throw new Error("The page didn't say what is at that place. Take a new picture.");
    if (it.blocked) throw new Error(BLOCKED[it.blocked] + (it.why ? ` (${it.why})` : ""));
    if (await closed(this.steps.page, p).catch(() => true)) throw new Error(BLOCKED.closed);
    return it.things;
  }

  /** What was asked about is what is pressed: it may have changed while it was asked. */
  async _still(p, was) {
    if (JSON.stringify(await this._hit(p)) !== JSON.stringify(was)) throw new Error("Something else came to that place just then, so nothing was pressed. Take a new picture.");
  }

  /** Everything there is asked about, and the strictest answer counts. -> what to call when it is done, once for each kind. */
  async _ask(things, more = {}) {
    const done = new Map();
    for (const it of things) {
      const after = await this.steps.browser.allowed({ kind: "click", label: it.name, role: it.role, place: true, ...more });
      if (after && after.does) done.set(after.does, after);
    }
    return [...done.values()];
  }

  _mouse(wc, type, p, more = {}) {
    const zoom = wc.getZoomFactor();
    const at = { x: Math.round(p.x * zoom), y: Math.round(p.y * zoom), ...more };
    wc.sendInputEvent({ type, ...at });
    // A page nobody sees keeps a move to itself until the next press, and would show its hidden buttons only then.
    if (type === "mouseMove") wc.sendInputEvent({ type: "mouseEnter", ...at });
  }

  /** The pointer goes there first: what shows itself only then is what would be pressed. */
  async _over(wc, p) {
    await this._hit(p);
    await this.steps._ask(MOVED);
    this._mouse(wc, "mouseMove", p);
    for (const end = Date.now() + HOVER_WAIT_MS; !await this.steps._ask("globalThis.vxMoved === true");) {
      if (Date.now() > end) throw new Error("The page didn't notice the pointer at that place, so nothing was pressed. Take a new picture and try again.");
      await pause(POLL_MS);
    }
    await pause(HOVER_MS);
    return this._hit(p);
  }

  async click({ x, y, count }) {
    const { steps } = this, wc = steps.page, p = await this._on(x, y), things = await this._over(wc, p);
    const done = await this._ask(things);
    await this._still(p, things);
    const times = Number(count) === DOUBLE && !done.length ? DOUBLE : 1;      // what was asked for once is done once
    await steps._act(wc, async () => {
      for (let n = 1; n <= times; n += 1) for (const type of ["mouseDown", "mouseUp"]) this._mouse(wc, type, p, { button: "left", clickCount: n });
    });
    for (const after of done) after();
    const { name } = things[things.length - 1], plainly = things.every((t) => t.role === "image");
    return `Clicked at ${x}, ${y}${name ? ` (on "${name}")` : ""}${plainly ? "; the page shows no button or link there, so look whether anything happened" : ""}`;
  }

  async drag({ x, y, to_x: toX, to_y: toY }) {
    const { steps } = this, wc = steps.page, a = await this._on(x, y), b = await this._on(toX, toY);
    if (Math.hypot(a.x - b.x, a.y - b.y) < LEAST_DRAG) throw new Error("Those two places are nearly the same. To press something, use click.");
    const on = await this._hit(b), it = await this._over(wc, a);
    // A drag begins with a press and ends with a release: "slide to pay" is a payment, and the bin deletes.
    const done = [...await this._ask(it), ...await this._ask(on), ...await this._ask(on, { kind: "drag", drop: on.map((t) => t.name).join(" ") })];
    await this._still(b, on);
    await this._still(a, it);
    // Counted also when it is taken back: letting go where it began may press what is there.
    const count = () => { for (const after of new Map(done.map((f) => [f.does, f])).values()) after(); };
    const carried = await steps._ask(CARRY(a, b));
    if (carried) {
      const no = carried === "held" ? await this._held(b, done) : new Error("The page didn't take it at that place.");
      await steps._ask(LAY(!no));
      if (no) throw no;
      count();
    } else {
      try { await steps._act(wc, () => this._pull(wc, a, b, done)); } finally { count(); }
    }
    return `Dragged from ${x}, ${y} to ${toX}, ${toY}`;
  }

  /** Just before it is let go: what is there now, for a bin that shows itself only while something is dragged. -> why not, or null */
  async _held(b, done) {
    try {
      await pause(HOVER_MS);
      done.push(...await this._ask(await this._hit(b)));
      const under = await this.steps._ask(UNDER(b.x, b.y));
      if (typeof under !== "string") throw new Error("The page didn't say what is at that place, so nothing was dropped there. Take a new picture.");
      done.push(...await this._ask([{ name: "", role: "image" }], { kind: "drag", drop: under }));
      return null;
    } catch (err) { return err; }
  }

  async _pull(wc, a, b, done) {
    await this.steps._ask(NO_CARRY);
    const held = { button: "left", clickCount: 1 };
    this._mouse(wc, "mouseDown", a, held);
    let end = a;                       // stopped on the way: let go where it was
    try {
      await pause(HOLD_MS);
      for (let i = 1; i <= DRAG_STEPS; i += 1) {
        const part = i / DRAG_STEPS;
        this._mouse(wc, "mouseMove", { x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part }, { button: "left", modifiers: ["leftButtonDown"] });
        await pause(DRAG_STEP_MS);
      }
      const no = await this._held(b, done);
      if (no) { this._mouse(wc, "mouseMove", a, { button: "left", modifiers: ["leftButtonDown"] }); await pause(HOLD_MS); throw no; }
      end = b;
    } finally {                        // the button never stays down
      if (!wc.isDestroyed()) { this._mouse(wc, "mouseUp", end, held); await this.steps._ask(CARRY_AGAIN).catch(() => {}); }
    }
  }
}

module.exports = { Places, SEE };
