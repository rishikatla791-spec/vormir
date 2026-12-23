/* WhatsApp Web in Vormir's own browser: a conversation, one message or one for later there, without the user's desktop
   WhatsApp, their mouse or their screen. It answers like desk-whatsapp-window.js (chat, find, write, shots, quick), so
   desk-talk-here.js and desk-whatsapp-send.js use either one, with the same checks before every Send.

   It uses the page the user signed in to (they scanned its QR code once, in Vormir's browser): the browser's own tab
   when WhatsApp is open there, else a window of the same browser that is never shown. Nothing here decides whom to
   answer: chat() says which chat is open, and write() looks again right before Send is pressed, in the page itself,
   that it is still that chat with those words. */
"use strict";

const { bare, nameOf, fullName, sameFull } = require("./desk-whatsapp");
const { found, pick, searched } = require("./desk-whatsapp-window");

const HOME = "https://web.whatsapp.com/";
const WHERE = "in Vormir's browser";
const SIGN_MS = 25000;                 // a page that is still loading, at most
const QR_MS = 60000;                   // its QR code shown: the desktop's WhatsApp is used meanwhile, without waiting again
const TYPED_MS = 2500, FOUND_MS = 6000, CHAT_OPEN_MS = 8000, FILL_MS = 4000, SENT_MS = 8000, REOPEN_MS = 10000, NUMBER_MS = 30000;
const LOOK_MS = 150, CLEAR_MS = 2000, CLICK_MS = 3000;
const PICTURE_MAX = 1280, PICTURE_QUALITY = 0.85, MESSAGES_KEPT = 60;
const NOT_SIGNED = "WhatsApp isn't signed in in Vormir's browser. Open web.whatsapp.com in Vormir's browser and scan its QR code with the phone once.";
const ELSEWHERE = "WhatsApp is open in another window of Vormir's browser. Close that one, or press Use here in it, then ask again.";
const toAsk = (why) => Object.assign(new Error(why), { ask: true });
const pause = (ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t.unref) t.unref(); });

/* Runs in the page. Only reads it, or types into and presses its own parts: its search box, its message box, a row of
   what the search found, its Send button. Stands alone, since it is sent to the page as text. */
function waPage(op, arg) {
  const tidy = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const flat = (s) => tidy(s).normalize("NFKC").toLowerCase();
  // Its words as shown: WhatsApp draws emoji as pictures, whose alt is the emoji itself.
  const textOf = (el) => {
    let s = "";
    const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 3) s += c.nodeValue; else if (c.nodeType === 1) { if (c.tagName === "IMG") s += c.getAttribute("alt") || ""; else if (c.tagName === "BR") s += " "; else walk(c); } } };
    if (el) walk(el);
    return tidy(s);
  };
  const HEADINGS = /^(?:chats?|contacts?(?: on whatsapp)?|groups?(?: in common)?|messages?|not in your contacts|other contacts|people)$/i;
  const NOTHING = /^no (?:chats|contacts|results|messages)/i;
  const TIME = /^\d{1,2}[:.]\d{2}(?:\s?[ap]\.?m\.?)?$/i;
  const main = document.querySelector("#main"), pane = document.querySelector("#pane-side");
  // The chat's name, not the line under it (online, typing, the members of a group): the first words in its header.
  const title = () => {
    const header = main && main.querySelector("header");
    if (!header) return "";
    const named = header.querySelector("[data-testid='conversation-info-header-chat-title']");
    if (named) return tidy(named.getAttribute("title") || textOf(named));
    for (const el of header.querySelectorAll("span[dir='auto']")) { const t = tidy(el.getAttribute("title") || textOf(el)); if (t) return t; }
    const t = header.querySelector("[title]");
    return tidy(t && t.getAttribute("title"));
  };
  const box = (target) => target === "search"
    ? document.querySelector("#side [contenteditable='true'], #side input[type='text'], #side input:not([type])")
    : main && main.querySelector("footer [contenteditable='true']");
  const valueOf = (el) => (!el ? null : el.tagName === "INPUT" ? tidy(el.value) : textOf(el));
  // What the list on the left shows, top to bottom: rows (a chat, with its name) and the headings over them.
  const rows = () => {
    if (!pane) return { out: [], items: [] };
    const out = [], items = [];
    for (const el of pane.querySelectorAll("*")) {
      const row = el.matches("[role='listitem'], [role='row']");
      if (row ? el.parentElement && el.parentElement.closest("[role='listitem'], [role='row']") : el.closest("[role='listitem'], [role='row']")) continue;
      if (row) {
        const t = el.querySelector("span[title]");
        const text = t ? tidy(t.getAttribute("title")) : textOf(el);
        if (text) { out.push({ texts: [text], titled: !!t }); items.push(el); }
      } else if (el.childElementCount === 0) {
        const text = tidy(el.textContent);
        if (HEADINGS.test(text) || NOTHING.test(text)) { out.push({ texts: [text], titled: false }); items.push(el); }
      }
      if (out.length >= 80) break;
    }
    // Its list is drawn in any order and moved into place: top to bottom is where each one is on the page.
    const at = items.map((el, i) => { const r = el.getBoundingClientRect(); return { i, b: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] }; })
      .sort((a, b) => a.b[1] - b.b[1] || a.i - b.i);
    return { out: at.map(({ i, b }) => ({ ...out[i], bounds: b })), items: at.map(({ i }) => items[i]) };
  };
  const press = (el) => {
    const r = el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, composed: true, button: 0, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
    el.dispatchEvent(new PointerEvent("pointerdown", o)); el.dispatchEvent(new MouseEvent("mousedown", o));
    el.dispatchEvent(new PointerEvent("pointerup", o)); el.dispatchEvent(new MouseEvent("mouseup", o)); el.click();
  };

  if (op === "state") {
    const text = document.body ? document.body.innerText.slice(0, 3000) : "";
    return { signed: !!pane, qr: !pane && !!document.querySelector("canvas[aria-label], [data-ref]"), elsewhere: !pane && /open in another window|use here/i.test(text) };
  }
  if (op === "chat") {
    if (!pane) return { signed: false, open: false, own: false, to: "", draft: "", messages: [] };
    if (!main) return { signed: true, open: false, own: false, to: "", draft: "", messages: [] };
    const to = title(), header = main.querySelector("header");
    const own = /\(you\)$/i.test(to) || !!(header && /message yourself/i.test(header.innerText));
    const messages = [];
    const isMessage = (el) => /^(?:true|false)_/.test(el.getAttribute("data-id") || "") || !!el.querySelector(".message-in, .message-out");
    for (const row of main.querySelectorAll("[data-id]")) {
      const id = row.getAttribute("data-id") || "";
      if (!isMessage(row) || (row.parentElement && [...main.querySelectorAll("[data-id]")].some((o) => o !== row && o.contains(row) && isMessage(o)))) continue;
      const pre = row.querySelector("[data-pre-plain-text]");
      const meta = /^\[([^,\]]+),\s*([^\]]+)\]\s*(.*?):\s*$/.exec(pre ? pre.getAttribute("data-pre-plain-text") || "" : "");
      const text = tidy([...row.querySelectorAll("span.selectable-text")].filter((s) => !s.parentElement.closest("span.selectable-text")).map(textOf).join(" "));
      const media = !!row.querySelector("img[src^='blob:']");
      const time = meta ? tidy(meta[1]) : tidy(([...row.querySelectorAll("span")].map((s) => tidy(s.textContent)).filter((t) => TIME.test(t)).pop()) || "");
      const mine = id.startsWith("true_") || (!id.startsWith("false_") && !!row.querySelector(".message-out"));
      if (!text && !media) continue;
      messages.push({ id, from: mine ? "You" : tidy(meta ? meta[3] : to), time, ...(meta ? { day: tidy(meta[2]) } : {}), media, text });
    }
    return { signed: true, open: true, own, to, draft: valueOf(box("message")) || "", messages: messages.slice(-arg.kept) };
  }
  if (op === "rows") return rows().out;
  if (op === "value") return valueOf(box(arg.target));
  // Into its own box only: all of what is there is replaced by the words. Null when the box isn't there.
  if (op === "type") {
    const el = box(arg.target);
    if (!el) return null;
    el.focus();
    if (el.tagName === "INPUT") el.select(); else { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    if (arg.text) document.execCommand("insertText", false, arg.text); else document.execCommand("delete");
    return valueOf(el);
  }
  // A row of what the search found, only when it is still the one with that name.
  if (op === "open") {
    const { out, items } = rows(), at = out[arg.index];
    if (!at || !at.titled || flat(at.texts[0]) !== flat(arg.name)) return false;
    const el = items[arg.index], target = el.querySelector("[role='gridcell'], [role='button'], [tabindex]") || el;
    target.scrollIntoView({ block: "center" });
    if (arg.press) press(target);
    const r = target.getBoundingClientRect();
    return { x: Math.round(r.x + Math.min(r.width / 2, 120)), y: Math.round(r.y + r.height / 2) };
  }
  // How the page is built, when something in it wasn't found: kinds of parts and how many, never a word of a chat.
  if (op === "shape") {
    const h = main && main.querySelector("header");
    const ids = (root) => (root ? [...new Set([...root.querySelectorAll("[data-testid]")].map((e) => e.getAttribute("data-testid")))].slice(0, 30) : []);
    const count = (root, sel) => (root ? root.querySelectorAll(sel).length : 0);
    return { main: !!main, header: !!h, headerSpans: count(h, "span"), headerDirAuto: count(h, "span[dir='auto']"), headerTitled: count(h, "[title]"), headerIds: ids(h),
      ids: [...document.querySelectorAll("#app [id]")].map((e) => e.id).filter((id) => /^[a-z-]+$/i.test(id)).slice(0, 20),
      messages: count(main, "[data-id]"), pre: count(main, "[data-pre-plain-text]"), footerBox: !!(main && main.querySelector("footer [contenteditable='true']")),
      listRoles: pane ? [...new Set([...pane.querySelectorAll("[role]")].map((e) => e.getAttribute("role")))] : [] };
  }
  // Send, only when the chat and the words in its box are still what was checked.
  if (op === "send") {
    if (!main || title() !== arg.to || flat(valueOf(box("message"))) !== flat(arg.text)) return "changed";
    const icon = main.querySelector("footer [data-icon='send'], footer [data-icon='wds-ic-send-filled']");
    const button = main.querySelector("footer button[aria-label='Send']") || (icon && icon.closest("button, [role='button']"));
    if (!button) return "none";
    press(button);
    return "pressed";
  }
  // A picture of one message, as JPEG in base64: what WhatsApp shows of it in the chat.
  if (op === "picture") {
    const row = main && [...main.querySelectorAll("[data-id]")].find((r) => r.getAttribute("data-id") === arg.id);
    const img = row && [...row.querySelectorAll("img[src^='blob:']")].sort((a, b) => b.naturalWidth * b.naturalHeight - a.naturalWidth * a.naturalHeight)[0];
    if (!img || !img.naturalWidth) return null;
    const scale = Math.min(1, arg.max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale); canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", arg.quality).replace(/^data:image\/jpeg;base64,/, "");
  }
  return null;
}

class WhatsAppWeb {
  /** page(): the web page WhatsApp is in (its webContents), opened when it isn't; go(url): loads it there. */
  /** click(x, y): a real click of the mouse in the page (Electron's own input), where the page's own press may be ignored;
      note(entry): a line in Vormir's Desktop log. */
  constructor({ page, go, click = null, note = () => {}, now = () => Date.now() }) {
    Object.assign(this, { pageOf: page, go, click, note, now, where: WHERE, phone: "", reopenedAt: 0, notSignedAt: -Infinity,
      right: (chat) => !!chat.own, wrong: "your own chat isn't the one that is open." });
    this.quick = { whatsapp: ({ phone }) => this.openNumber(phone) };
  }
  async page(op, arg = {}) {
    const wc = await this.pageOf();
    return wc.executeJavaScript(`(${waPage.toString()})(${JSON.stringify(op)}, ${JSON.stringify(arg)})`, true);
  }
  async until(look, ms) { for (const end = this.now() + ms; ;) { const v = await look(); if (v || this.now() > end) return v; await pause(LOOK_MS); } }

  /** Is WhatsApp signed in there? A page that is still loading is waited for; one that isn't signed in is asked about
      again only after a while, so that the desktop's WhatsApp is used at once meanwhile. */
  async signedIn() {
    if (this.now() - this.notSignedAt < QR_MS) return false;
    const state = await this.until(async () => { const s = await this.page("state").catch(() => null); return s && (s.signed || s.qr || s.elsewhere) ? s : null; }, SIGN_MS);
    if (state && state.signed) return true;
    // Only its QR code is remembered, for a minute: the user may scan it and ask again at once.
    if (state && state.qr) this.notSignedAt = this.now();
    return false;
  }
  async state() {
    const s = await this.page("state").catch(() => null);
    if (s && s.elsewhere) throw new Error(ELSEWHERE);
    if (!s || !s.signed) throw new Error(NOT_SIGNED);
  }
  /** The chat that is open there: { open, own, to, draft, messages }. Another one may have been opened: then the
      user's own is opened again, as on the desktop. */
  async chat({ reopen = true } = {}) {
    const c = await this.page("chat", { kept: MESSAGES_KEPT });
    if (!c || !c.signed) { await this.state(); throw new Error(NOT_SIGNED); }
    if (reopen && !c.own && this.phone && this.now() - this.reopenedAt > REOPEN_MS) {
      this.reopenedAt = this.now();
      await this.openNumber(this.phone);
      return this.page("chat", { kept: MESSAGES_KEPT });
    }
    return c;
  }
  /** A chat by its number, as WhatsApp's own link does: { ready, same, chat } like desk-quick.js. */
  async openNumber(phone) {
    const number = String(phone || "").replace(/\D/g, "");
    if (!number) throw new Error("No number to open.");
    const was = await this.page("chat", { kept: 1 }).catch(() => null);
    await this.go(`${HOME}send?phone=${number}`);
    const chat = await this.until(async () => { const c = await this.page("chat", { kept: 1 }).catch(() => null); return c && c.signed && c.open && bare(c.to) ? c : null; }, NUMBER_MS);
    if (!chat) { await this.state(); return { ready: false, same: false, chat: "" }; }
    return { ready: !was || was.to !== chat.to || chat.own, same: !!was && was.to === chat.to, chat: nameOf(chat.to) };
  }

  /** Open the chat of the one person or group the user named, by WhatsApp's own search: { name, full }. Nothing is typed
      anywhere but the search box; nothing is opened when nobody fits or more than one does, nor kept when the chat that
      opens has another name. */
  async find(asked, said = asked) {
    await this.state();
    const done = async (why, ask = false) => { await this.page("type", { target: "search", text: "" }).catch(() => {}); return ask ? toAsk(why) : new Error(why); };
    // What an earlier search left there is cleared first, so that what this one finds is told from it.
    await this.page("type", { target: "search", text: "" }).catch(() => null);
    const before0 = await this.until(async () => { const r = await this.page("rows"); return searched(r) ? null : r; }, CLEAR_MS);
    const listed = before0 ? JSON.stringify(before0.map((r) => r.texts)) : "";
    if (await this.page("type", { target: "search", text: asked }) === null) throw new Error("WhatsApp's search box wasn't found. Nothing was sent.");
    const shown = await this.until(async () => bare(await this.page("value", { target: "search" }) || "") === bare(asked), TYPED_MS);
    if (!shown) throw await done("The name didn't go into WhatsApp's search box as it was typed. Nothing was sent.");
    // What it finds comes while it is typed: its own headings shown, the same twice in a row and not the list as it was
    // is all of it. Without the headings it may still be the list of chats, which a new message can reorder.
    let before = "", rows = [];
    const settled = await this.until(async () => {
      rows = await this.page("rows");
      const now = JSON.stringify(rows.map((r) => r.texts)), same = searched(rows) && now === before && now !== listed;
      before = now;
      return same;
    }, FOUND_MS);
    if (!settled) throw await done("WhatsApp's search didn't show what it found in time. Nothing was sent: try again in a moment.");
    const indexOf = (f) => rows.findIndex((r) => JSON.stringify(r.bounds) === JSON.stringify(f.bounds) && r.texts[0] === f.title);
    const list = found(rows.map((r) => ({ texts: r.texts, bounds: r.bounds }))).filter((f) => { const i = indexOf(f); return i >= 0 && rows[i].titled; });
    const choice = pick(asked, list, said);
    if (choice.none) throw await done(`WhatsApp's search shows no chat or contact called ${asked}. Nothing was sent: ask the user how it is saved in WhatsApp (a name is enough: never ask for a number).`, true);
    if (choice.many) throw await done(`${choice.many.length} chats fit ${asked}: ${choice.many.join(", ")}. Nothing was sent: ask the user which one, by name.`, true);
    const title = nameOf(choice.row.title), full = fullName(choice.row.title);
    // Opened with a real click first; then with the page's own press, which some of WhatsApp's parts answer instead.
    const index = indexOf(choice.row);
    const opens = async (how) => {
      const at = await this.page("open", { index, name: choice.row.title, press: how === "press" });
      if (!at) return null;
      if (how === "mouse") await this.click(at.x, at.y);
      return this.until(async () => { const c = await this.chat({ reopen: false }).catch(() => null); return c && c.open && !c.own && sameFull(c.to, full) ? c : null; }, how === "mouse" ? CLICK_MS : CHAT_OPEN_MS);
    };
    const chat = (this.click && await opens("mouse")) || await opens("press");
    if (!chat) {
      const shown = nameOf((await this.chat({ reopen: false }).catch(() => ({ to: "" }))).to) || "no chat";
      const shape = await this.page("shape").catch((err) => ({ error: err.message }));
      this.note({ kind: "browser", app: "WhatsApp Web", text: `Open the WhatsApp chat with ${title} in Vormir's browser`, status: "failed", detail: JSON.stringify({ shown: shown === "no chat" ? "none" : "another", ...shape }).slice(0, 1500) });
      throw await done(`WhatsApp opened ${shown}, not ${title}. Nothing was sent.`);
    }
    this.note({ kind: "browser", app: "WhatsApp Web", text: `Open the WhatsApp chat with ${title} in Vormir's browser`, status: "done" });
    await this.page("type", { target: "search", text: "" }).catch(() => null);
    return { name: title, full };
  }

  /** Write one answer in the chat of the conversation and send it. The page checks again, as Send is pressed, that it is
      still that chat with those words. An error says unsent: true when Send wasn't pressed, so it surely didn't go. */
  async write(text) {
    let pressed = false;
    try {
      const words = String(text || "").replace(/\s*\n\s*/g, " ").trim();
      if (!words) throw new Error("there was nothing to send.");
      if (!this.right(await this.chat())) throw new Error(this.wrong);
      if (await this.page("type", { target: "message", text: words }) === null) throw new Error("WhatsApp's message box wasn't found.");
      const there = await this.until(async () => { const c = await this.chat({ reopen: false }); return this.right(c) && bare(c.draft) === bare(words) ? c : null; }, FILL_MS);
      if (!there) throw new Error("the message box didn't take the words.");
      const last = await this.chat({ reopen: false });
      if (!this.right(last) || bare(last.draft) !== bare(words)) throw new Error("the chat changed before it was sent.");
      // Taken as pressed until the page says it wasn't: the page may press it and then be gone before it answers.
      pressed = true;
      const did = await this.page("send", { to: last.to, text: last.draft });
      if (did === "changed") { pressed = false; throw new Error("the chat changed before it was sent."); }
      if (did === "none") { pressed = false; throw new Error("WhatsApp's Send button wasn't found."); }
      if (did !== "pressed") throw new Error("WhatsApp didn't say whether Send was pressed.");
      if (!await this.until(async () => bare((await this.chat({ reopen: false })).draft) !== bare(words), SENT_MS)) throw new Error("Send was pressed, but the words are still in the box.");
    } catch (err) {
      throw Object.assign(err, { unsent: !pressed });
    }
  }
  /** The pictures in messages, for Helios to look at, as JPEG in base64; and how many couldn't be taken. */
  async shots(pictures) {
    const images = [];
    for (const p of pictures || []) {
      if (!p || !p.id) continue;
      const image = await this.page("picture", { id: p.id, max: PICTURE_MAX, quality: PICTURE_QUALITY }).catch((err) => { console.warn(`[whatsapp web] a picture couldn't be looked at: ${err.message}`); return null; });
      if (image) images.push(image);
    }
    return { images, unseen: (pictures || []).length - images.length };
  }
}

/** Which WhatsApp a request uses: the one in Vormir's browser when it is signed in there, unless the user's words ask for
    the desktop's; else the desktop's (home). */
const DESKTOP = /\b(?:on|in|from|with|via|using|through) (?:my |the |your )?(?:desktop|pc|laptop|computer)\b|\bdesktop(?:'s)? (?:whatsapp|app)\b|\bwhatsapp (?:desktop|app)\b/i;
const asksDesktop = (words) => DESKTOP.test(String(words || ""));
async function chooseWhatsApp(words, web, home) {
  if (!web || asksDesktop(words)) return home;
  return await web.signedIn().catch(() => false) ? web : home;
}

/** Would a browser tool use WhatsApp by hand? That would skip every check before Send, and read chats that weren't
    asked for: WhatsApp is used only by whatsapp_talk and whatsapp_send. name: the browser tool; args: what it was given;
    url: the page open in Browser now; words: what the user asked in this request. Pure. */
const BY_HAND = "Not done: WhatsApp is never used with the browser tools, which would skip its checks before Send. A conversation or a message with someone, in Vormir's browser or on the desktop, is whatsapp_talk (or whatsapp_send for one message): call it now, with the name the user gave. It opens WhatsApp in Vormir's browser by itself.";
const LEAVES = new Set(["browser_navigate", "browser_run"]);
function byHand({ name, args, url = "", words = "" }) {
  if (/web\.whatsapp\.com|\bwhats ?app\b/i.test(JSON.stringify(args || {}))) return true;
  if (String(url).startsWith(HOME) && !LEAVES.has(name)) return true;
  const said = String(words || "");
  // A person to chat with or write to, on WhatsApp or in Vormir's browser: "go chat with sainaath in vormir's browser".
  const someone = /\b(?:chat|chatting|talk|talking|msg|message|messaging|text|texting|reply|convo|ping|dm)(?:\s+(?:with|to))?\s+(?!(?:apps?|about|on|in|the|a|an|for|is|are|and|or)\b)[\p{L}]/iu.test(said);
  return someone && (/\bwhats ?app\b/i.test(said) || /\b(?:vormir'?s?|own|its)\s+browser\b/i.test(said));
}

module.exports = { WhatsAppWeb, waPage, chooseWhatsApp, asksDesktop, byHand, BY_HAND, HOME, NOT_SIGNED };
