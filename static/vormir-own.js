/* Vormir's own Windows, in the page (desktop app only): give it a task and go on working, watch it, stop it, close it.

   The app does the work (desktop/desk-own.js). This shows what it is doing, and makes the chat of each task. */
(function () {
  "use strict";

  const desk = window.vormirDesktop && window.vormirDesktop.own;
  const wrap = document.getElementById("vx-own"), btn = document.getElementById("vx-own-btn"), panel = document.getElementById("vx-own-panel");
  if (!wrap || !btn || !panel) return;
  if (!desk) { wrap.hidden = true; return; }

  const PHASES = { off: "Closed. It opens with the first task.", opening: "Opening. Sign in there once, in its window.", starting: "Getting ready\u2026", ready: "Open. Your mouse and keyboard stay yours." };
  const plain = (err) => new Error(String(err.message).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ""));
  const call = (f) => f().catch((err) => { throw plain(err); });
  const toast = (msg, kind = "info") => { if (window.toast) window.toast(msg, { kind, timeout: 6000 }); };
  let state = { phase: "off", shown: false, why: "", control: false, needsYes: false, doing: null, waiting: [], last: null, talk: null };
  let draft = "", busy = "";

  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  /** A button that says what went wrong, and can't be pressed twice while it works. */
  function button(text, act, main = false) {
    const b = el("button", main ? "is-main" : "", text);
    b.type = "button";
    b.disabled = busy === text;
    b.addEventListener("click", async () => {
      busy = text;
      draw();
      try { await act(); } catch (err) { toast(plain(err).message, "error"); }
      busy = "";
      draw();
    });
    return b;
  }
  const row = (...parts) => { const r = el("div", "vx-own-row"); r.append(...parts.filter(Boolean)); return r; };
  const openChat = (id) => { setOpen(false); window.vormirChats.select(id); };

  async function give(text) {
    const said = await call(() => desk.task(text));
    draft = "";
    return said;
  }
  async function close() {
    const sure = !window.confirmDialog || await window.confirmDialog({ title: "Close Vormir's Windows?", body: "Everything open in it is closed. What isn't saved there is lost.", confirmLabel: "Close it", danger: true });
    if (sure) await desk.close();
  }

  function form() {
    const f = el("form", "vx-own-form"), t = el("textarea");
    t.placeholder = "Give Vormir a task, then go on with your work";
    t.setAttribute("aria-label", "Task for Vormir's own Windows");
    t.maxLength = 8000;
    t.value = draft;
    t.addEventListener("input", () => { draft = t.value; go.disabled = !draft.trim(); });
    // Enter starts it, Shift+Enter makes a new line; not while an input method is composing.
    t.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); f.requestSubmit(); } });
    const go = el("button", "is-main", state.doing || state.waiting.length ? "Add to the list" : "Start");
    go.type = "submit";
    go.disabled = !draft.trim();
    f.addEventListener("submit", async (e) => { e.preventDefault(); if (!draft.trim()) return; try { toast(await give(draft)); } catch (err) { toast(err.message, "error"); } draw(); });
    f.append(t, go);
    return f;
  }

  function draw() {
    const { phase, doing, waiting, last } = state, open = phase === "ready", live = document.activeElement && document.activeElement.tagName === "TEXTAREA" && panel.contains(document.activeElement);
    btn.classList.toggle("is-on", phase !== "off");
    btn.classList.toggle("is-busy", !!doing || !!state.talk || phase === "opening" || phase === "starting");
    btn.title = doing ? `Vormir is working in its own Windows: ${doing.text}` : "Vormir's own Windows: give it a task and go on with your work";
    if (panel.hidden) return;
    const parts = [el("b", "", "Vormir's own Windows")];
    if (state.needsYes) parts.push(el("p", "", "Windows has to allow a second session. It asks once after each restart of this PC: press Yes there. Other computers still can't connect."), row(button("Allow", () => desk.allow(), true)));
    else parts.push(el("p", phase === "off" && state.why ? "is-bad" : "", phase === "off" && state.why ? state.why : state.control ? "You have the mouse there. Vormir waits until you give it back." : PHASES[phase] || ""));
    if (phase !== "off") parts.push(row(state.shown ? button("Put it away", () => desk.hide()) : button("Watch", () => desk.watch(), true), button("Close it", close)));
    if (state.talk) {
      const { to, total, thinking, chatId } = state.talk, b = el("div", "vx-own-box");
      b.append(el("span", "vx-own-task", `Chatting with you on WhatsApp, in ${to}`), el("p", "", thinking ? "Writing an answer\u2026" : `${total} answer${total === 1 ? "" : "s"} so far. Write there from your phone; \u201cstop\u201d ends it.`), row(button("Open its chat", () => openChat(chatId)), button("End the chat", () => desk.endTalk())));
      parts.push(b);
    }
    if (doing && !state.talk) {
      const b = el("div", "vx-own-box");
      b.append(el("span", "vx-own-task", doing.text), el("p", "", doing.step || (open ? "Thinking\u2026" : "Waiting for its Windows\u2026")), row(doing.chatId && button("Open its chat", () => openChat(doing.chatId)), button("Stop", () => desk.stop())));
      parts.push(b);
    }
    for (const t of waiting) { const b = el("div", "vx-own-box"); b.append(el("span", "vx-own-task", t.text), row(el("p", "", "Waiting"), button("Take it off", () => desk.drop(t.id)))); parts.push(b); }
    if (last && !doing) {
      const b = el("div", "vx-own-box");
      b.append(el("b", "", last.ok ? "Done" : "Not finished"), el("span", "vx-own-task", last.text), el("p", last.ok ? "" : "is-bad", last.said), row(last.chatId && button("Open its chat", () => openChat(last.chatId))));
      parts.push(b);
    }
    parts.push(form());
    panel.replaceChildren(...parts);
    if (live) { const t = panel.querySelector("textarea"); t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
  }

  function setOpen(on) {
    panel.hidden = !on;
    btn.setAttribute("aria-expanded", String(on));
    draw();
    if (on) panel.querySelector("textarea").focus();
  }
  btn.addEventListener("click", () => setOpen(panel.hidden));
  document.addEventListener("pointerdown", (e) => { if (!panel.hidden && !wrap.contains(e.target) && !(e.target.closest && e.target.closest("dialog"))) setOpen(false); });
  panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); setOpen(false); btn.focus(); } });

  desk.onState((s) => { state = s; draw(); });
  desk.state().then((s) => { state = s; draw(); }).catch(() => {});
  // Its turn: a chat for it, and the message in it.
  desk.onBegin(async ({ id, text }) => {
    try { await desk.began({ id, ...(await window.vormirChats.startOwn(text)) }); } catch (err) { desk.refused(id, plain(err).message); }
  });
  // Written on WhatsApp, for the chat that holds the conversation.
  desk.onSay(async ({ id, chatId, text, pictures = [], unseen = 0 }) => {
    try { await desk.began(await window.vormirChats.sayFromWhatsApp(chatId, text, { pictures, unseen })); } catch (err) { desk.refused(id, plain(err).message); }
  });
  desk.onHalt(({ queryId }) => { if (window.vormirStopReply) window.vormirStopReply(queryId); });
  desk.onShowChat(({ chatId }) => window.vormirChats.select(chatId));
  // The user wanted a task on their own desktop rather than here: a chat of its own there, opened.
  desk.onMine(async ({ text }) => {
    try { await window.vormirChats.startMine(text); } catch (err) { toast(`Couldn't start it on your own Windows: ${plain(err).message}`, "error"); }
  });

  window.vormirOwn = {
    show: () => setOpen(true),
    give,
    take: (text) => call(() => desk.take(text)).catch((err) => err.message),
    message: (chatId, text) => call(() => desk.message(chatId, text)),
    began: (what) => desk.began(what).catch(() => {}),
    refused: (id, why) => { desk.refused(id, why).catch(() => {}); },
  };
})();
