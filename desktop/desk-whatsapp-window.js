/* WhatsApp's window, for a conversation in it (desk-whatsapp.js): the chat that is open, an answer written and sent,
   close-ups of the pictures in it. The same on the user's own desktop (desk-talk-here.js) and in Vormir's own Windows
   (desk-own.js): only the helper and the Desktop connector it is given differ.

   Nothing here decides whom to answer: read() says which chat is open, and write() looks again right before Send is
   pressed that it is the right one: right(chat), the user's own unless the conversation is with someone they named. */
"use strict";

const { bare } = require("./desk-whatsapp");

const tidy = (s) => String(s || "").replace(/\s+/g, " ").trim();

// WhatsApp draws its window with WebView2: the window in front of its own, where the mouse lands.
const WEBVIEW = /webview/i;
const WHATSAPP = /^whatsapp/i, MESSAGE_BOX = /^type a message/i, SEND_BUTTON = /^send$/i;
// A close-up of a picture: big enough to see, small enough to send quickly.
const SHOT_MAX = 1280, SHOT_QUALITY = 85;
// The part of WhatsApp's window where messages are seen (under its heading, over the box), and how a wheel turn moves them.
const VIEW_TOP = 130, VIEW_BOTTOM = 110, WHEEL_PX = 100, VIEW_TRIES = 4, SETTLE_MS = 350;
const LOOK_MS = 15000, FILL_MS = 4000, SENT_MS = 8000, REOPEN_MS = 10000, FIT_MIN = 300;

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
    if (!part) throw new Error(`WhatsApp's ${name === SEND_BUTTON ? "Send button" : "message box"} wasn't found.`);
    return part;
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
      if (!this.right(await this.chat())) throw new Error(this.wrong);
      // WhatsApp's box takes only what is typed into it: a value given to it from outside is ignored.
      const handle = await this.front();
      let box = await this.part(handle, /edit/i, MESSAGE_BOX);
      if (await this.uncover(handle, box)) box = await this.part(handle, /edit/i, MESSAGE_BOX);
      await this.desktop.act({ element_id: box.id, action: "click" });
      await this.inFront(handle);
      await this.desktop.key({ keys: "ctrl+a" });
      await this.inFront(handle);
      await this.desktop.type({ text });
      const there = await this.until(async () => { const c = await this.chat({ reopen: false }); return this.right(c) && bare(c.draft) === bare(text); }, FILL_MS);
      if (!there) throw new Error("the message box didn't take the words.");
      const send = await this.part(handle, /button/i, SEND_BUTTON);
      const last = await this.chat({ reopen: false });
      if (!this.right(last) || bare(last.draft) !== bare(text)) throw new Error("the chat changed before it was sent.");
      pressed = true;
      await this.desktop.act({ element_id: send.id, action: "click" });
      if (!await this.until(async () => bare((await this.chat({ reopen: false })).draft) !== bare(text), SENT_MS)) throw new Error("Send was pressed, but the words are still in the box.");
    } catch (err) {
      // Before the press nothing went, so it may be tried again; after it, it may have gone.
      throw Object.assign(err, { unsent: !pressed });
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

module.exports = { WhatsAppWindow, FILL_MS, SENT_MS };
