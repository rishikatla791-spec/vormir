/* node --test desktop/test: WhatsApp in Vormir's own browser (desk-whatsapp-web.js), against a page that acts like
   WhatsApp Web: search, open, type, Send, and every check before Send. The page's own script is tested in a real page
   by desk-whatsapp-web.page.test.js. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { WhatsAppWeb, chooseWhatsApp, asksDesktop, byHand } = require("../desk-whatsapp-web");

/* WhatsApp Web as waPage() sees it: its list (rows), the open chat, its two boxes and Send. */
function fakePage({ signed = true, people = [{ title: "Sainaath 📚" }, { title: "Vishnu Kumar" }], qr = false } = {}) {
  const page = { signed, qr, elsewhere: false, search: "", open: null, draft: "", sent: [], typed: [], messages: [], lag: 0, deaf: false, swapOnSend: null, loads: [] };
  const placed = (rows) => rows.map((r, i) => ({ ...r, bounds: [0, i * 72, 400, 72] }));
  const list = () => placed(page.search ? [{ texts: ["Chats"], titled: false }, ...people.filter((p) => p.title.toLowerCase().includes(page.search.toLowerCase())).map((p) => ({ texts: [p.title], titled: true }))]
    : people.map((p) => ({ texts: [p.title], titled: true })));
  page.run = async (op, arg) => {
    if (op === "state") return { signed: page.signed, qr: page.qr, elsewhere: page.elsewhere };
    if (op === "chat") return !page.signed ? { signed: false, open: false, own: false, to: "", draft: "", messages: [] }
      : { signed: true, open: !!page.open, own: page.open === "Rishi (You)", to: page.open || "", draft: page.draft, messages: [...page.messages] };
    if (op === "rows") return list();
    if (op === "value") return arg.target === "search" ? (page.lag > 0 && page.lag-- ? "" : page.search) : page.draft;
    if (op === "type") {
      page.typed.push([arg.target, arg.text]);
      if (arg.target === "search") { if (!page.deaf) page.search = arg.text; return page.search; }
      if (!page.open) return null;
      page.draft = arg.text;
      return page.draft;
    }
    if (op === "open") {
      const r = list()[arg.index];
      if (!r || !r.titled || r.texts[0] !== arg.name) return false;
      page.target = r.texts[0];
      if (arg.press && !page.pressDeaf) { page.pressed = (page.pressed || 0) + 1; page.open = page.swapOnOpen || r.texts[0]; }
      return { x: 120, y: r.bounds[1] + 36 };
    }
    if (op === "shape") return { main: !!page.open, header: !!page.open, headerSpans: 0 };
    if (op === "send") {
      if (page.goneOnSend) { page.sent.push([page.open, page.draft]); throw new Error("the page was closed"); }
      if (page.swapOnSend) page.open = page.swapOnSend;
      if (page.open !== arg.to || page.draft !== arg.text) return "changed";
      page.sent.push([page.open, page.draft]); page.messages.push({ id: `true_${page.sent.length}`, from: "You", time: "13:40", media: false, text: page.draft }); page.draft = "";
      return "pressed";
    }
    if (op === "picture") return arg.id === "false_pic" ? "BASE64" : null;
    return null;
  };
  return page;
}
function web(page) {
  let t = 0;
  const w = new WhatsAppWeb({ page: async () => null, go: async (url) => { page.loads.push(url); const m = /phone=(\d+)/.exec(url); if (m) page.open = m[1] === "919999999999" ? "Rishi (You)" : "Sainaath 📚"; }, now: () => (t += 700) });
  w.page = page.run;
  return w;
}

test("browser WhatsApp: a name is found with its own search, opened, and the whole name is what every Send is checked by", async () => {
  const page = fakePage(), w = web(page);
  assert.equal(await w.signedIn(), true);
  const found = await w.find("sainaath", "go chat with sainaath");
  assert.deepEqual(found, { name: "Sainaath", full: "Sainaath 📚" });
  assert.equal(page.open, "Sainaath 📚");
  assert.deepEqual(page.typed, [["search", ""], ["search", "sainaath"], ["search", ""]]);   // only the search box: cleared, the name, cleared
  page.lag = 3; page.search = ""; page.open = null;
  assert.equal((await w.find("sainaath")).full, "Sainaath 📚");        // shown a moment later: waited for
});

test("browser WhatsApp: nobody, two who fit, a name that never shows, or another chat opening: nothing is opened or sent", async () => {
  let page = fakePage(), w = web(page);
  await assert.rejects(w.find("priya"), (err) => err.ask === true && /no chat or contact called priya.*never ask for a number/.test(err.message));
  page = fakePage({ people: [{ title: "Vishnu Kumar" }, { title: "Vishnu Reddy" }] }); w = web(page);
  await assert.rejects(w.find("vishnu"), (err) => err.ask === true && /2 chats fit vishnu/.test(err.message));
  assert.equal(page.open, null);
  page = fakePage(); page.deaf = true; w = web(page);
  await assert.rejects(w.find("sainaath"), /didn't go into WhatsApp's search box/);
  page = fakePage(); page.swapOnOpen = "Sam"; w = web(page);
  await assert.rejects(w.find("sainaath"), /opened Sam, not Sainaath/);
  for (const p of [page, fakePage()]) assert.deepEqual(p.sent, []);
  // Not signed in, or open in another window: said so, nothing typed.
  page = fakePage({ signed: false, qr: true }); w = web(page);
  assert.equal(await w.signedIn(), false);
  await assert.rejects(w.find("sainaath"), /isn't signed in in Vormir's browser/);
  page.elsewhere = true; page.qr = false;
  await assert.rejects(w.find("sainaath"), /open in another window/);
  assert.deepEqual(page.typed, []);
});

test("browser WhatsApp: Send only in the right chat, with exactly those words, checked again in the page as it is pressed", async () => {
  const page = fakePage(), w = web(page);
  const { full } = await w.find("sainaath");
  w.right = (c) => !c.own && c.to === full;
  await w.write("hi ra\nhow are you");
  assert.deepEqual(page.sent, [["Sainaath 📚", "hi ra how are you"]]);
  // Another chat came in front just as Send was to be pressed: nothing went, and it says so.
  page.swapOnSend = "Sam";
  await assert.rejects(w.write("second"), (err) => err.unsent === true && /changed before it was sent/.test(err.message));
  assert.equal(page.sent.length, 1);
  // Not the chat it is for: not even typed.
  page.swapOnSend = null; page.open = "Sam"; const typed = page.typed.length;
  await assert.rejects(w.write("third"), (err) => err.unsent === true);
  assert.equal(page.typed.length, typed);
  await assert.rejects(w.write("  "), /nothing to send/);
  // The page pressed Send and was gone before it answered: it may have gone, so it is never tried again.
  page.open = "Sainaath 📚"; page.goneOnSend = true;
  await assert.rejects(w.write("fourth"), (err) => err.unsent === false);
});

test("browser WhatsApp: the user's own chat by number, and a picture they were sent, looked at", async () => {
  const page = fakePage(), w = web(page);
  const opened = await w.quick.whatsapp({ phone: "+91 99999 99999" });
  assert.equal(opened.ready, true);
  assert.match(page.loads[0], /^https:\/\/web\.whatsapp\.com\/send\?phone=919999999999$/);
  assert.equal((await w.chat({ reopen: false })).own, true);
  assert.deepEqual(await w.shots([{ id: "false_pic", media: true }, { id: "false_gone", media: true }, { media: true }]), { images: ["BASE64"], unseen: 2 });
});

test("browser WhatsApp: a real click opens the row; when the page ignores it, its own press does; when neither, the log says how the page is built", async () => {
  const clicks = [], notes = [];
  let page = fakePage(), w = web(page);
  Object.assign(w, { click: async (x, y) => { clicks.push([x, y]); if (page.mouseWorks) page.open = page.target; }, note: (e) => notes.push(e) });
  page.mouseWorks = true;
  assert.equal((await w.find("sainaath")).full, "Sainaath 📚");
  assert.deepEqual([clicks.length, page.pressed || 0], [1, 0]);
  page = fakePage(); w = web(page);
  Object.assign(w, { click: async () => {}, note: (e) => notes.push(e) });
  assert.equal((await w.find("sainaath")).full, "Sainaath 📚");
  assert.equal(page.pressed, 1);
  page = fakePage(); page.pressDeaf = true; w = web(page);
  Object.assign(w, { click: async () => {}, note: (e) => notes.push(e) });
  await assert.rejects(w.find("sainaath"), /opened no chat, not Sainaath/);
  const failed = notes.at(-1);
  assert.equal(failed.status, "failed");
  assert.deepEqual(JSON.parse(failed.detail), { shown: "none", main: false, header: false, headerSpans: 0 });
  assert.deepEqual(page.sent, []);
});

test("which WhatsApp: only words about the desktop's WhatsApp keep it there, not the word desktop in a message", () => {
  for (const yes of ["chat with vishnu on my desktop", "use desktop whatsapp", "send it from the laptop", "whatsapp app please", "in the desktop's whatsapp"]) assert.equal(asksDesktop(yes), true, yes);
  for (const no of ["send vishnu: I fixed my desktop", "tell him the desktop is new", "go chat with sainaath"]) assert.equal(asksDesktop(no), false, no);
});

test("browser WhatsApp: the list of chats alone is never taken for what the search found, and an earlier search is cleared first", async () => {
  // A new message reorders the list while the search hasn't drawn yet: nothing is picked from it.
  const page = fakePage({ people: [{ title: "Vishnu Kumar" }, { title: "Vishnu Reddy" }] }), w = web(page), run = page.run;
  page.run = async (op, arg) => (op === "rows" && page.search && !page.drawn
    ? [{ texts: ["Sam"], titled: true, bounds: [0, 0, 400, 72] }, { texts: ["Vishnu Kumar"], titled: true, bounds: [0, 72, 400, 72] }] : run(op, arg));
  w.page = page.run;
  await assert.rejects(w.find("vishnu"), /didn't show what it found in time/);
  assert.equal(page.open, null);
  page.drawn = true;
  await assert.rejects(w.find("vishnu"), /2 chats fit vishnu/);
  // The same name twice in a row: the second search is told from the first.
  const again = fakePage(), w2 = web(again);
  await w2.find("sainaath"); again.open = null;
  assert.equal((await w2.find("sainaath")).full, "Sainaath 📚");
  assert.equal(again.search, "");
});

test("which WhatsApp: the browser's when signed in there, the desktop's when the user says desktop or it isn't signed in", async () => {
  const home = { home: true };
  const signed = web(fakePage()), not = web(fakePage({ signed: false, qr: true }));
  assert.equal(await chooseWhatsApp("chat with sainaath", signed, home), signed);
  assert.equal(await chooseWhatsApp("chat with sainaath on my desktop whatsapp", signed, home), home);
  assert.equal(await chooseWhatsApp("chat with sainaath", not, home), home);
  assert.equal(await chooseWhatsApp("chat with sainaath", null, home), home);
  // Not signed in: not asked again for a while, so the desktop's is used at once.
  let asked = 0; const once = web(fakePage({ signed: false, qr: true })), run = once.page;
  once.page = async (op, arg) => { if (op === "state") asked += 1; return run(op, arg); };
  await chooseWhatsApp("chat", once, home); await chooseWhatsApp("chat", once, home);
  assert.equal(asked, 1);
});

test("the browser tools never use WhatsApp by hand: a chat or message with someone goes to whatsapp_talk or whatsapp_send", () => {
  const no = (name, args, url, words) => assert.equal(byHand({ name, args, url, words }), true, `${name} ${JSON.stringify(args)} ${words}`);
  const yes = (name, args, url, words) => assert.equal(byHand({ name, args, url, words }), false, `${name} ${JSON.stringify(args)} ${words}`);
  no("browser_read", {}, "https://example.com/", "go chat with sainaath in vormir's browser");
  no("browser_navigate", { url: "web.whatsapp.com" }, "", "open it");
  no("browser_run", { steps: [{ do: "open", url: "https://web.whatsapp.com/" }] }, "", "do it");
  no("browser_read", {}, "https://web.whatsapp.com/", "what is on the page");
  no("browser_click", { element_id: 3 }, "https://web.whatsapp.com/", "click it");
  no("browser_read", {}, "", "message vishnu on whatsapp");
  yes("browser_navigate", { url: "github.com" }, "https://web.whatsapp.com/", "open github");   // leaves WhatsApp's page
  yes("browser_read", {}, "https://news.example/", "read me this page");
  yes("browser_run", { steps: [] }, "", "search the web for whatsapp-free chat apps");
  yes("browser_navigate", { url: "chatgpt.com" }, "", "open chatgpt in vormir's browser");
});
