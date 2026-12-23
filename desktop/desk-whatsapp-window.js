/* WhatsApp's window, for a conversation in it (desk-whatsapp.js): the chat that is open, an answer written and sent,
   close-ups of the pictures in it. The same on the user's own desktop (desk-talk-here.js) and in Vormir's own Windows
   (desk-own.js): only the helper and the Desktop connector it is given differ.

   Nothing here decides whom to answer: read() says which chat is open, and write() looks again right before Send is
   pressed that it is the right one: right(chat), the user's own unless the conversation is with someone they named. */
"use strict";

const { bare, nameOf, wordsOf, sameName, namedIn, fullName, sameFull } = require("./desk-whatsapp");

const tidy = (s) => String(s || "").replace(/\s+/g, " ").trim();

// WhatsApp draws its window with WebView2: the window in front of its own, where the mouse lands.
const WEBVIEW = /webview/i;
const WHATSAPP = /^whatsapp/i, MESSAGE_BOX = /^type a message/i, SEND_BUTTON = /^send$/i;
// A close-up of a picture: big enough to see, small enough to send quickly.
const SHOT_MAX = 1280, SHOT_QUALITY = 85;
// The part of WhatsApp's window where messages are seen (under its heading, over the box), and how a wheel turn moves them.
const VIEW_TOP = 130, VIEW_BOTTOM = 110, WHEEL_PX = 100, VIEW_TRIES = 4, SETTLE_MS = 350;
const TYPED_MS = 2500, UNTOLD_MS = 400;                   // how long WhatsApp may take to show the name typed in its search
const LOOK_MS = 15000, FILL_MS = 4000, SENT_MS = 8000, REOPEN_MS = 10000, FIT_MIN = 300;
// WhatsApp's search: its box, the headings over what it finds, and how long it may take.
const SEARCH_BOX = /^search/i, OPEN_MS = 20000, FOUND_MS = 6000, CHAT_OPEN_MS = 5000;
const HEADINGS = /^(?:chats?|contacts?(?: on whatsapp)?|groups?(?: in common)?|messages?|not in your contacts|other contacts|people)$/i;
// Under these are people and groups; under "Messages" only words someone wrote, which name nobody.
const PEOPLE = /^(?:chats?|contacts?(?: on whatsapp)?|groups?(?: in common)?|not in your contacts|other contacts|people)$/i;
const WHEN = /^(?:\d{1,2}:\d{2}(?:\s?[ap]\.?m\.?)?|yesterday|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})$/i;

const top = (r) => (Array.isArray(r.bounds) ? Number(r.bounds[1]) || 0 : 0);
const sorted = (rows) => (rows || []).map((r, i) => ({ r, i })).sort((a, b) => top(a.r) - top(b.r) || a.i - b.i).map((x) => x.r);
/** Has WhatsApp shown what its search found: a heading over it, or that it found nothing? Pure. */
const NOTHING = /^no (?:chats|contacts|results|messages)/i;
const lone = (r) => { const t = (r.texts || []).map(tidy).filter(Boolean); return t.length <= 1 ? t[0] || tidy(r.name) : ""; };
const searched = (rows) => (rows || []).some((r) => { const t = lone(r); return !!t && (HEADINGS.test(t) || NOTHING.test(t)); });
/** The people and groups in what WhatsApp's search lists (desk-native.cs ChatRows), top to bottom: { title, section,
    bounds }. A row's title is its first words that aren't a time. Pure. */
function found(rows) {
  let section = "";
  const out = [];
  for (const row of sorted(rows)) {
    const texts = (row.texts || []).map(tidy).filter(Boolean), alone = texts.length <= 1 ? texts[0] || tidy(row.name) : "";
    if (alone && HEADINGS.test(alone)) { section = alone; continue; }
    if (alone && NOTHING.test(alone)) continue;
    if (section && !PEOPLE.test(section)) continue;
    const title = texts.find((t) => !WHEN.test(t)) || tidy(row.name);
    if (bare(title) && Array.isArray(row.bounds)) out.push({ title, section, bounds: row.bounds });
  }
  return out;
}
/** The one the user named among them: { row }, { many: [names] } or { none: true }. All the asked words have to be in the
    name WhatsApp shows. Then the longest name the user wrote out whole wins ("Vishnu Priya" over "Vishnu", when they wrote
    "Vishnu Priya"); else the name exactly as asked; else the only one. Two rows left are always asked about, even with the
    same name: nothing tells two people apart that are saved alike. Pure. */
const label = (f) => `${nameOf(f.title)}${f.section ? ` (${f.section})` : ""}`;
/** The words the user wrote just before and after the name, wherever they wrote it. Pure. */
function nextTo(said, asked) {
  const all = String(said || "").normalize("NFKC").split(/[^\p{L}\p{M}\p{N}]+/u).map(bare).filter(Boolean), w = wordsOf(asked), out = new Set();
  all.forEach((_, i) => { if (w.length && w.every((x, k) => all[i + k] === x)) { if (i > 0) out.add(all[i - 1]); if (all[i + w.length]) out.add(all[i + w.length]); } });
  return out;
}
function pick(asked, list, said = "") {
  const fits = list.filter((f) => sameName(asked, f.title)), size = (f) => wordsOf(f.title).length;
  const written = fits.filter((f) => namedIn(said, f.title)), longest = Math.max(0, ...written.map(size));
  const exact = fits.filter((f) => size(f) === wordsOf(asked).length);
  const sure = written.length ? written.filter((f) => size(f) === longest) : exact.length ? exact : fits;
  // "vishnu priya" written, "Vishnu" asked: "Vishnu Priya Reddy" has a word the user wrote next to it, which "Vishnu" lacks.
  const near = nextTo(said, asked), more = (f) => wordsOf(f.title).filter((w) => near.has(w)).length;
  if (sure.length === 1 && fits.some((f) => f !== sure[0] && more(f) > more(sure[0]))) return { many: fits.filter((f) => f === sure[0] || more(f) > more(sure[0])).map(label) };
  return sure.length === 1 ? { row: sure[0] } : sure.length ? { many: sure.map(label) } : { none: true };
}
// Something only the user can answer: what Vormir asked is held for their answer (desk-consent.js holdTalk).
const toAsk = (why) => Object.assign(new Error(why), { ask: true });
const inside = (b, [x, y, w, h]) => b[0] + b[2] / 2 >= x && b[0] + b[2] / 2 <= x + w && b[1] + b[3] / 2 >= y && b[1] + b[3] / 2 <= y + h;

// What Vormir typed into a chat's box and didn't see go, by chat: that much it may write over.
const leftBy = new Map();

class WhatsAppWindow {
  /** helper: calls the native helper there (windows, chat_read, at, scroll, screenshot). desktop: its Desktop connector
      (read, window, act, key, type). quick: opens a chat by number. where: "in Vormir's Windows", for what is said. */
  constructor({ helper, desktop, quick, where, now = () => Date.now() }) {
    Object.assign(this, { helper, desktop, quick, where, now, phone: "", reopenedAt: 0, right: (chat) => !!chat.own, wrong: "your own chat isn't the one that is open." });
  }

  async window() { return (await this.helper.call("windows")).find((w) => WHATSAPP.test(String(w.app)) && !w.minimized) || null; }
  /** The chat that is open there. Another task may have left a different one: then the user's own is opened again. */
  async chat({ reopen = true } = {}) {
    const win = await this.window();
    if (!win) throw new Error(`WhatsApp isn't open ${this.where}.`);
    const chat = await this.helper.call("chat_read", { handle: Number(win.handle) }, LOOK_MS);
    if (reopen && !chat.own && this.phone && this.now() - this.reopenedAt > REOPEN_MS) {
      this.reopenedAt = this.now();
      await this.quick.whatsapp({ phone: this.phone });
      const again = await this.window() || win;
      return { ...await this.helper.call("chat_read", { handle: Number(again.handle) }, LOOK_MS), handle: String(again.handle) };
    }
    return { ...chat, handle: String(win.handle) };
  }
  async part(handle, role, name) {
    const read = await this.desktop.read({ window_handle: handle });
    const part = read.elements.find((e) => role.test(e.role) && name.test(tidy(e.name)));
    if (!part) throw new Error(`WhatsApp's ${name === SEND_BUTTON ? "Send button" : name === SEARCH_BOX ? "search box" : "message box"} wasn't found.`);
    return part;
  }
  /** WhatsApp in front: opened when it isn't, brought back when it is minimised. */
  async show() {
    const was = (await this.helper.call("windows")).find((w) => WHATSAPP.test(String(w.app)));
    if (!was) await this.desktop.openApp({ name: "WhatsApp" });
    else if (was.minimized) await this.desktop.window({ window_handle: String(was.handle), action: "restore" });
    if (!await this.until(() => this.window(), OPEN_MS)) throw new Error(`WhatsApp didn't open ${this.where}.`);
    return this.front();
  }
  /** WhatsApp's own search box: over the list of chats, never the one that searches in a chat's messages. */
  searchBox(read) {
    const box = read.elements.find((e) => /edit/i.test(e.role) && MESSAGE_BOX.test(tidy(e.name)));
    const edge = box && box.bounds ? box.bounds[0] : Infinity;
    return read.elements.find((e) => /edit/i.test(e.role) && SEARCH_BOX.test(tidy(e.name)) && e.bounds && e.bounds[0] + e.bounds[2] / 2 < edge) || null;
  }
  /** Open the chat of the one person or group the user named, by WhatsApp's own search: { name, full } as WhatsApp shows
      it. said: the user's own words. Nothing is typed anywhere but the search box; nothing is opened when nobody fits,
      more than one does, or the search didn't show its results; nor kept when the chat that opens has another name. */
  async find(asked, said = asked) {
    const handle = await this.show();
    const box = this.searchBox(await this.desktop.read({ window_handle: handle }));
    if (!box) throw new Error("WhatsApp's search box wasn't found. Nothing was sent.");
    const done = async (why, ask = false) => {
      if (await this.inFront(handle).then(() => true, () => false)) await this.desktop.key({ keys: "escape" }).catch(() => {});
      return ask ? toAsk(why) : new Error(why);
    };
    await this.desktop.act({ element_id: box.id, action: "click" });
    // The name goes only into the search box: not into a chat's message box, where it could be sent.
    const focused = this.searchBox(await this.desktop.read({ window_handle: handle }));
    if (!focused || !focused.focused) throw new Error("WhatsApp's search box didn't take the typing, so nothing was typed. Nothing was sent.");
    // A name from before may still be in it (WhatsApp keeps it): emptied first, else the list it shows would already be
    // what the search finds, and nothing would seem to change.
    if ((focused.value || "").trim()) {
      await this.inFront(handle);
      await this.desktop.key({ keys: "ctrl+a" });
      // Still the search box that has the keys, right before Backspace: never a message box with the user's draft.
      const still = this.searchBox(await this.desktop.read({ window_handle: handle }));
      if (!still || !still.focused) throw await done("WhatsApp's search box lost the typing, so nothing was typed. Nothing was sent.");
      await this.inFront(handle);
      await this.desktop.key({ keys: "backspace" });
      const emptied = await this.until(async () => { const b = this.searchBox(await this.desktop.read({ window_handle: handle })); return b && b.focused && !(b.value || "").trim(); }, LOOK_MS);
      if (!emptied) throw await done("WhatsApp's search box couldn't be emptied of what it held. Nothing was sent: try again in a moment.");
    }
    // What the list shows before: what search finds has to be something else, not the list as it was.
    const listed = JSON.stringify(((await this.window().then((w) => w && this.helper.call("chat_rows", { handle: Number(w.handle) }, LOOK_MS)).catch(() => null)) || []).map((r) => r.texts));
    await this.inFront(handle);
    await this.desktop.key({ keys: "ctrl+a" });
    await this.inFront(handle);
    await this.desktop.type({ text: asked });
    // WhatsApp may show what was typed a moment later: it is waited for, and has to be the name exactly. Its desktop app
    // may not say at all what its search box holds: then the name must not be in the message box instead, and below
    // what the search finds has to come in place of the list (2026-12-23: it never said, so every search failed).
    const typed = await this.until(async () => {
      const b = this.searchBox(await this.desktop.read({ window_handle: handle }));
      const v = b ? bare(b.value || "") : null;
      return v === bare(asked) ? "shown" : v === "" ? "untold" : null;
    }, TYPED_MS);
    if (!typed) throw await done("The name didn't go into WhatsApp's search box as it was typed. Nothing was sent. Tell the user WhatsApp's search didn't take the name; never ask them for a number.");
    if (typed === "untold") {
      await new Promise((r) => setTimeout(r, UNTOLD_MS));
      const c = await this.chat({ reopen: false }).catch(() => null);
      if (c && bare(asked) && bare(c.draft || "").includes(bare(asked))) throw new Error(`The name went into the message box of ${nameOf(c.to) || "the open chat"} instead of the search, and is still there, not sent. Nothing was sent.`);
    }
    // What it finds comes while it is typed: its headings shown, and the same twice in a row, is all of it.
    let before = "", rows = [];
    const settled = await this.until(async () => {
      const win = await this.window();
      rows = win ? await this.helper.call("chat_rows", { handle: Number(win.handle) }, LOOK_MS) : [];
      const now = JSON.stringify(rows.map((r) => r.texts)), same = searched(rows) && now === before && now !== listed;
      before = now;
      return same;
    }, FOUND_MS);
    if (!settled) throw await done("WhatsApp's search didn't show what it found in time. Nothing was sent: try again in a moment.");
    const choice = pick(asked, found(rows), said);
    if (choice.none) throw await done(`WhatsApp's search shows no chat or contact called ${asked}. Nothing was sent: ask the user how it is saved in WhatsApp (a name is enough: never ask for a number).`, true);
    if (choice.many) throw await done(`${choice.many.length} chats fit ${asked}: ${choice.many.join(", ")}. Nothing was sent: ask the user which one, by name.`, true);
    const title = nameOf(choice.row.title), read = await this.desktop.read({ window_handle: handle });
    const part = read.elements.find((e) => inside(e.bounds || [0, 0, 0, 0], choice.row.bounds) && bare(nameOf(e.name)) === bare(title))
      || read.elements.find((e) => inside(e.bounds || [0, 0, 0, 0], choice.row.bounds) && (e.actions || []).includes("click"));
    if (!part) throw await done(`${title} was found, but its row couldn't be clicked. Nothing was sent.`);
    await this.inFront(handle);
    await this.desktop.act({ element_id: part.id, action: "click" });
    // The chat that opens has to show the whole name of the row, emoji and all: else it may be someone else.
    const full = fullName(choice.row.title);
    const chat = await this.until(async () => { const c = await this.chat({ reopen: false }).catch(() => null); return c && c.open && !c.own && sameFull(c.to, full) ? c : null; }, CHAT_OPEN_MS);
    if (!chat) {
      const shown = nameOf((await this.chat({ reopen: false }).catch(() => ({ to: "" }))).to) || "no chat";
      throw await done(`WhatsApp opened ${shown}, not ${title}. Nothing was sent.`);
    }
    return { name: title, full };
  }
  async until(look, ms) { for (const end = this.now() + ms; ;) { const v = await look(); if (v || this.now() > end) return v; await new Promise((r) => setTimeout(r, 150)); } }

  /** WhatsApp's window, in front: the one its page is drawn in. */
  async front() {
    const all = await this.helper.call("windows"), open = all.filter((w) => !w.minimized);
    const win = open.find((w) => WEBVIEW.test(`${w.app} ${w.appName}`) && /whatsapp/i.test(String(w.title))) || open.find((w) => WHATSAPP.test(String(w.app)));
    if (!win) throw new Error(`WhatsApp isn't open ${this.where}.`);
    await this.desktop.window({ window_handle: String(win.handle), action: "focus" });
    return String(win.handle);
  }
  /** Typing goes to the window in front: it has to be WhatsApp still, not something the user went on to. */
  async inFront(handle) {
    const w = await this.helper.call("foreground").catch(() => null);
    if (!w || (String(w.handle) !== handle && !/whatsapp|webview/i.test(`${w.app} ${w.appName}`))) throw new Error("another window came in front of WhatsApp.");
  }
  /** Something over the message box (the taskbar, where WhatsApp's window reaches under it): the window then ends where
      that begins. True when it was moved. */
  async uncover(handle, box) {
    const [x, y, w, h] = box.bounds, over = await this.helper.call("at", { x: x + Math.round(w / 2), y: y + Math.round(h / 2) }).catch(() => null);
    if (!over || !over.bounds || String(over.handle) === handle || /whatsapp|webview/i.test(`${over.app} ${over.appName}`)) return false;
    const win = (await this.helper.call("windows")).find((v) => String(v.handle) === handle), top = over.bounds[1];
    if (!win || top < win.bounds[1] + FIT_MIN) return false;
    await this.desktop.window({ window_handle: handle, action: "move", x: win.bounds[0], y: win.bounds[1], width: win.bounds[2], height: top - win.bounds[1] });
    return true;
  }
  /** Write one answer in the chat of the conversation and send it. Looked at again before the press: nobody else may get it.
      An error says unsent: true when Send wasn't pressed, so it surely didn't go. */
  async write(text) {
    let pressed = false;
    try {
      const now = await this.chat();
      if (!this.right(now)) throw new Error(this.wrong);
      // Words in the box that Vormir didn't leave there itself (a try before) are the user's: never written over.
      if (bare(now.draft) && !(leftBy.get(now.to) || "").startsWith(bare(now.draft))) throw Object.assign(new Error("the user has started writing something in that chat themself. It is left as it is."), { notDone: true, why: "there is something you started writing in that chat, so it was left as it is." });
      // WhatsApp's box takes only what is typed into it: a value given to it from outside is ignored.
      const handle = await this.front();
      let box = await this.part(handle, /edit/i, MESSAGE_BOX);
      if (await this.uncover(handle, box)) box = await this.part(handle, /edit/i, MESSAGE_BOX);
      await this.desktop.act({ element_id: box.id, action: "click" });
      await this.inFront(handle);
      await this.desktop.key({ keys: "ctrl+a" });
      await this.inFront(handle);
      leftBy.set(now.to, bare(text));
      await this.desktop.type({ text });
      const there = await this.until(async () => { const c = await this.chat({ reopen: false }); return this.right(c) && bare(c.draft) === bare(text); }, FILL_MS);
      if (!there) throw new Error("the message box didn't take the words.");
      const send = await this.part(handle, /button/i, SEND_BUTTON);
      const last = await this.chat({ reopen: false });
      if (!this.right(last) || bare(last.draft) !== bare(text)) throw new Error("the chat changed before it was sent.");
      pressed = true;
      await this.desktop.act({ element_id: send.id, action: "click" });
      if (!await this.until(async () => bare((await this.chat({ reopen: false })).draft) !== bare(text), SENT_MS)) throw new Error("Send was pressed, but the words are still in the box.");
      leftBy.delete(now.to);
    } catch (err) {
      // Before the press nothing went, so it may be tried again (not with notDone: the user was there); after it, it may have gone.
      throw Object.assign(err, { unsent: !pressed || err.notDone === true });
    }
  }
  /** Close-ups of the pictures the user sent, for Helios to look at, as JPEG in base64; and how many couldn't be taken. */
  async shots(pictures) {
    const images = [], win = pictures.length ? await this.window().catch(() => null) : null;
    let moved = false;
    for (const p of pictures) {
      if (!Array.isArray(p.bounds) || p.bounds.length !== 4) continue;
      try {
        const seen = await this.inView(p, win);
        moved = moved || seen.moved;
        const shot = await this.helper.call("screenshot", { region: seen.bounds, max: SHOT_MAX, quality: SHOT_QUALITY }, LOOK_MS);
        if (shot && shot.image) images.push(shot.image);
      } catch (err) {
        console.warn(`[whatsapp] a picture couldn't be looked at: ${err.message}`);
      }
    }
    // Back to the newest messages: what comes next is read there.
    if (moved && win) await this.helper.call("scroll", { ...this.chatMiddle(win), direction: "down", amount: 50 }).catch(() => {});
    return { images, unseen: pictures.length - images.length };
  }
  chatMiddle(win) { const [x, y, w, h] = win.bounds; return { x: x + Math.round(w * 0.7), y: y + Math.round(h / 2) }; }
  /** Where a picture is once it is in sight: the user may have scrolled, or it is above the newest ones. */
  async inView(p, win) {
    let bounds = p.bounds, moved = false, step = WHEEL_PX;
    if (!win || !Array.isArray(win.bounds)) return { bounds, moved };
    const top = win.bounds[1] + VIEW_TOP, bottom = win.bounds[1] + win.bounds[3] - VIEW_BOTTOM, room = bottom - top;
    // Aimed at the middle of the view; how far one turn of the wheel moves the messages is learnt from the first one.
    const aim = top + Math.max(0, Math.round((room - Math.min(bounds[3], room)) / 2));
    const inSight = (b) => b[1] >= top && b[1] + Math.min(b[3], room) <= bottom;
    for (let i = 0; i < VIEW_TRIES && !inSight(bounds); i += 1) {
      const off = bounds[1] - aim, turns = Math.max(1, Math.min(20, Math.round(Math.abs(off) / step)));
      await this.helper.call("scroll", { ...this.chatMiddle(win), direction: off < 0 ? "up" : "down", amount: turns });
      moved = true;
      await new Promise((r) => setTimeout(r, SETTLE_MS));
      const now = (await this.helper.call("chat_read", { handle: Number(win.handle) }, LOOK_MS)).messages || [];
      const same = now.filter((m) => m.media && m.time === p.time && tidy(m.text) === tidy(p.text) && Array.isArray(m.bounds));
      if (!same.length) break;
      const next = same[same.length - 1].bounds, went = Math.abs(next[1] - bounds[1]) / turns;
      if (went > 0) step = went;
      bounds = next;
    }
    return { bounds, moved };
  }
}

module.exports = { searched, WhatsAppWindow, FILL_MS, SENT_MS, found, pick };
