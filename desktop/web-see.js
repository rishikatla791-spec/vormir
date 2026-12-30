/* Seeing a page as it is: the picture of it, the pictures in it, and scrolling to what is out of sight.

   square(img)        the page's picture in the top left of a 1000 by 1000 one. Some models say where something is in
                      thousandths of the picture and some in its pixels; here the two are the same place
   LIST_PICTURES      the pictures on a page (or in one of its frames), and how much of each is in sight
   GET_PICTURE        one of them whole, in its own size, also when the page shows only a corner of it
   SCROLL             scrolls the box at a place, or the page, any of four ways, and says how far it went */
"use strict";

const { WebContentsView, nativeImage } = require("electron");
const { NAMED } = require("./desk-web-parts");

const SIDE = 1000;
const BYTES = 4;                       // of one pixel
const GREY = 0x80;
const LEAST = { width: 200, height: 80 };        // smaller ones are logos and icons
const MOST_PICTURES = 20;
const LONGEST = 1600;                  // a picture's longer side, as it is sent
const LOAD_PICTURE_MS = 5000;
const WHOLE = 0.97;                    // in sight, but for a rounded edge

/** -> { img, width, height }: the square picture, and how much of it is the page. */
function square(img) {
  // A screen at 125% gives a picture with more pixels than it says.
  const flat = img.getScaleFactors().some((f) => f !== 1) ? nativeImage.createFromBuffer(img.toPNG()) : img;
  const was = flat.getSize(), by = Math.min(1, SIDE / Math.max(was.width, was.height));
  const width = Math.max(1, Math.round(was.width * by)), height = Math.max(1, Math.round(was.height * by));
  const page = by < 1 ? flat.resize({ width, height, quality: "best" }) : flat;
  const from = page.toBitmap(), to = Buffer.alloc(SIDE * SIDE * BYTES, GREY);
  for (let i = BYTES - 1; i < to.length; i += BYTES) to[i] = 0xff;
  for (let y = 0; y < height; y += 1) from.copy(to, y * SIDE * BYTES, y * width * BYTES, (y + 1) * width * BYTES);
  return { img: nativeImage.createFromBitmap(to, { width: SIDE, height: SIDE }), width, height };
}

const LIST_PICTURES = `(() => { ${NAMED}
  const els = [], out = [];
  if (innerWidth < 40 || innerHeight < 20) return out;
  const inSight = (el, r) => {
    let box = [Math.max(0, r.left), Math.max(0, r.top), Math.min(innerWidth, r.right), Math.min(innerHeight, r.bottom)];
    for (let up = el.parentElement; up; up = up.parentElement) {
      if (up === document.body || up === document.documentElement || getComputedStyle(up).overflow === "visible") continue;
      const c = up.getBoundingClientRect(); box = [Math.max(box[0], c.left), Math.max(box[1], c.top), Math.min(box[2], c.right), Math.min(box[3], c.bottom)];
    }
    return Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]) / (r.width * r.height);
  };
  const look = (root) => { for (const el of root.querySelectorAll("*")) {
    if (el.shadowRoot) look(el.shadowRoot);
    if (!/^(IMG|CANVAS)$/.test(el.tagName)) continue;
    const r = el.getBoundingClientRect(), width = el.naturalWidth || (el.tagName === "CANVAS" && el.width) || Math.round(r.width), height = el.naturalHeight || (el.tagName === "CANVAS" && el.height) || Math.round(r.height);
    if (r.width < 1 || r.height < 1 || width < ${LEAST.width} || height < ${LEAST.height} || !el.checkVisibility({ visibilityProperty: true })) continue;
    let file = /^https?:/.test(el.currentSrc || "") ? new URL(el.currentSrc).pathname.split("/").pop() : "";
    try { file = decodeURIComponent(file); } catch (err) { /* a name in an older alphabet: as it is written */ }
    out.push({ i: els.push(el) - 1, name: tidy(el.getAttribute("alt")) || tidy(el.getAttribute("aria-label")) || tidy(el.getAttribute("title")) || tidy(file), width, height, seen: inSight(el, r) });
  } };
  look(document); globalThis.vxPictures = els; return out.sort((a, b) => b.width * b.height - a.width * a.height).slice(0, ${MOST_PICTURES});
})()`;

const DRAW = `const draw = (from, w, h) => { const by = Math.min(1, ${LONGEST} / Math.max(w, h)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w * by)); c.height = Math.max(1, Math.round(h * by));
  const pen = c.getContext("2d"); pen.fillStyle = "#fff"; pen.fillRect(0, 0, c.width, c.height); pen.drawImage(from, 0, 0, c.width, c.height); return { png: c.toDataURL("image/png").split(",")[1], width: c.width, height: c.height }; };`;
/** -> { png, width, height }, or { src } when the page itself may not read it (another site's), or null when it is gone. */
const GET_PICTURE = (i) => `(async () => { ${DRAW}
  const el = (globalThis.vxPictures || [])[${Number(i)}]; if (!el || !el.isConnected) return null;
  // Not decode(): on a page nobody sees, it never answers.
  if (el.tagName === "IMG" && !(el.complete && el.naturalWidth)) await new Promise((r) => { el.addEventListener("load", r, { once: true }); el.addEventListener("error", r, { once: true }); setTimeout(r, ${LOAD_PICTURE_MS}); el.loading = "eager"; });
  try { return draw(el, el.naturalWidth || el.width, el.naturalHeight || el.height); } catch (err) { return { src: el.currentSrc || "" }; }
})()`;
const DRAW_FILE = (base64, type) => `(async () => { ${DRAW}
  const bytes = Uint8Array.from(atob(${JSON.stringify(base64)}), (c) => c.charCodeAt(0)), it = await createImageBitmap(new Blob([bytes], { type: ${JSON.stringify(type)} })); return draw(it, it.width, it.height); })()`;
/** The same from the picture's own file. Never on the page itself: it could name any address as its picture, and would
    then hold what another site only gives to the user. Only a picture is taken, and drawn on an empty page of Vormir's. */
async function drawFile(bytes, type) {
  if (!/^image\//i.test(type)) throw new Error("That isn't a picture.");
  const view = new WebContentsView({ webPreferences: { partition: "vormir-drawing", sandbox: true, contextIsolation: true, nodeIntegration: false } }), wc = view.webContents;
  try { await wc.loadURL("about:blank"); return await wc.executeJavaScript(DRAW_FILE(bytes.toString("base64"), type)); } finally { wc.close(); }
}

const WAYS = { up: ["top", -1], down: ["top", 1], left: ["left", -1], right: ["left", 1] };
/** at: { x, y } on the page, or null for the page itself (or, when that can't go further, the largest box that can).
    -> { by, now, most }: how far it went, where it is, and how far it can go; { path, at } for a frame of another site,
    which has to be asked itself: which frame of which, and the same place in it (past: it was, and can't: what is around it);
    { none: true } when nothing there goes further that way. */
const SCROLL = (direction, px, at, past = false) => { const [side, sign] = WAYS[direction]; return `(() => {
  const side = "${side}", sign = ${sign}, px = ${Number(px)}, at = ${JSON.stringify(at)}, past = ${Boolean(past)};
  const spot = side === "top" ? "scrollTop" : "scrollLeft", most = (el) => side === "top" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
  const can = (el) => { if (!el || most(el) < 2) return false; const doc = el.ownerDocument;
    if (el !== doc.scrollingElement && !/^(auto|scroll|overlay)$/.test(getComputedStyle(el)[side === "top" ? "overflowY" : "overflowX"])) return false;
    // Not tried out with a small step: a box that snaps to its slides goes straight back. Right to left counts down from 0.
    const back = side === "left" && getComputedStyle(el).direction === "rtl", low = back ? -most(el) : 0; return (sign > 0 ? low + most(el) - el[spot] : el[spot] - low) >= 1; };
  /* null when it didn't move after all */
  const go = (el) => { const was = el[spot]; for (const step of [px, side === "top" ? el.clientHeight : el.clientWidth]) { el.scrollBy({ [side]: sign * step, behavior: "instant" }); if (Math.abs(el[spot] - was) >= 0.5) return { by: Math.round(Math.abs(el[spot] - was)), now: Math.round(Math.abs(el[spot])), most: most(el) }; } return null; };
  const inside = (el) => { try { return el.contentDocument; } catch (err) { return null; } };
  if (at) {
    let doc = document, el = null, { x, y } = at; const path = [];
    for (;;) {
      const next = doc.elementFromPoint(x, y); if (!next || next === el) break;
      el = next; if (el.shadowRoot) { doc = el.shadowRoot; continue; }
      if (!/^(IFRAME|FRAME)$/.test(el.tagName)) break;
      const d = inside(el); if (!d && past) break;
      const r = el.getBoundingClientRect(), all = doc.defaultView || el.ownerDocument.defaultView;
      x -= r.x + el.clientLeft; y -= r.y + el.clientTop; path.push(Array.from({ length: all.length }, (_, i) => all[i]).indexOf(el.contentWindow));
      if (!d) return { path, at: { x, y } };
      doc = d;
    }
    for (let e = el; e;) { const went = can(e) && go(e); if (went) return went; e = e.parentElement || e.getRootNode().host || (e.ownerDocument.defaultView || {}).frameElement || null; }
    return { none: true };
  }
  const page = can(document.scrollingElement) && go(document.scrollingElement); if (page) return page;
  let best = null, size = 0;
  const look = (root) => { for (const el of root.querySelectorAll("*")) {
    if (el.shadowRoot) look(el.shadowRoot);
    const d = el.tagName === "IFRAME" ? inside(el) : null, box = d ? d.scrollingElement : el; if (d) look(d);
    if (!box || most(box) < 2) continue;
    const r = el.getBoundingClientRect(), area = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
    if (area > size && can(box)) { best = box; size = area; }
  } };
  look(document); return (best && go(best)) || { none: true };
})()`; };

/** What a page's reader should know of its pictures: words leave them out. */
function picturesNote(all) {
  if (!all.length) return "";
  const one = (p) => `${p.name ? `"${p.name}"` : "one without a name"}, ${p.width} by ${p.height}${p.seen < WHOLE ? ", only partly in sight" : ""}`;
  return `[Pictures here: ${all.slice(0, 5).map(one).join("; ")}. The step picture of browser_run gives one whole.]`;
}

module.exports = { square, picturesNote, LIST_PICTURES, GET_PICTURE, drawFile, SCROLL, WAYS, SIDE };
