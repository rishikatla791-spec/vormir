/* Settings, Voice (desktop app only): get the voice files, pick the key, microphone, language and speaking voice,
   and try it. The work is done in the app (desktop/desk-voice.js); every choice is saved as it is made. */
(function () {
  "use strict";

  const desk = window.vormirDesktop && window.vormirDesktop.voice;
  const box = document.getElementById("set-voice"), body = document.getElementById("set-voice-body"), status = document.getElementById("set-voice-status");
  const dialog = document.getElementById("settings-dialog");
  if (!desk || !box || !body || !dialog) return;
  box.hidden = false;

  const SPEAK = { voice: "When I ask by voice", always: "Every answer", off: "Never" };
  const PACES = [[0.8, "Slow"], [1, "Normal"], [1.25, "Fast"], [1.5, "Very fast"]];
  const COUNTDOWNS = [0, 3, 5, 10];
  const CODES = { Space: "Space", Insert: "Insert", Home: "Home", End: "End", Pause: "Pause" };
  const SAMPLE = "Hello. This is how I read answers to you.";
  const mb = (bytes) => `${Math.round(bytes / 1e6)} MB`;
  const names = new Intl.DisplayNames(["en"], { type: "language" });
  let state = null, busy = "", picking = false;

  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function say(text, kind) { status.textContent = text; status.className = `settings-status${kind ? ` ${kind}` : ""}`; }
  function button(text, cls, act) {
    const b = el("button", cls, text);
    b.type = "button";
    b.addEventListener("click", () => Promise.resolve(act(b)).catch((err) => { busy = ""; say(String(err.message).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ""), "error"); draw(); }));
    return b;
  }
  async function save(changes) { state = await desk.set(changes); say("Saved."); draw(); }
  function choose(id, label, options, value, change, help) {
    const wrap = el("div"), l = el("label", "field-label", label), s = el("select", "field");
    s.id = `set-voice-${id}`; l.htmlFor = s.id;
    for (const [v, t] of options) s.append(new Option(t, String(v), false, String(v) === String(value)));
    s.addEventListener("change", () => change(s.value).catch((err) => say(err.message, "error")));
    wrap.append(l, s);
    if (help) wrap.append(el("p", "field-help", help));
    return wrap;
  }

  function model(m) {
    const row = el("li"), text = el("div", "settings-row-text", m.label), use = state.settings.model === m.name && m.installed;
    const size = m.size + (state.engine ? 0 : state.engineSize);
    text.append(el("span", "settings-row-sub", `${m.about} ${mb(size)}${m.installed ? ", on this PC" : " to download once"}`));
    row.append(text);
    const under = state.installing && state.installing.model === m.name;
    if (under) {
      const bar = el("progress", "vx-voice-progress");
      bar.max = state.installing.total; bar.value = state.installing.done;
      bar.setAttribute("aria-label", `Downloading ${m.label}`);
      row.append(bar, button("Cancel", "btn-ghost btn-sm", () => desk.cancelInstall()));
    } else if (!m.installed) row.append(button("Get", "btn-secondary btn-sm", async () => { say("Downloading\u2026"); state.installing = { model: m.name, done: 0, total: size }; draw(); state = await desk.install(m.name).finally(refresh); say("Voice is ready."); }));
    else {
      if (use) row.append(el("span", "vx-voice-use", "In use")); else row.append(button("Use", "btn-secondary btn-sm", () => save({ model: m.name })));
      row.append(button("Remove", "btn-ghost btn-sm", async () => { state = await desk.remove(m.name); say(`${m.label} was removed.`); draw(); }));
    }
    return row;
  }

  // The key is chosen by pressing it. Esc, or clicking elsewhere, keeps the old one.
  function keyPicker() {
    const wrap = el("div"), l = el("span", "field-label", "Talk key");
    const b = button(picking ? "Press the keys\u2026" : state.shortcut, "field vx-voice-key", () => { picking = true; draw(); body.querySelector(".vx-voice-key").focus(); });
    b.setAttribute("aria-label", `Talk key: ${state.shortcut}. Press to change it.`);
    b.addEventListener("keydown", (e) => {
      if (!picking) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Escape") { picking = false; draw(); return; }
      const key = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : /^Digit\d$/.test(e.code) ? e.code.slice(5) : /^F\d{1,2}$/.test(e.code) ? e.code : CODES[e.code];
      const mods = [e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean);
      if (!key) return;
      if (!mods.length) { say("Add Ctrl, Alt or Shift to it.", "error"); return; }
      picking = false;
      save({ shortcut: [...mods, key].join("+") }).catch((err) => say(err.message, "error"));
    });
    b.addEventListener("blur", () => { if (picking) { picking = false; draw(); } });
    wrap.append(l, b, el("p", "field-help", state.keyFree ? `Hold it and speak, then let go. Or tap it once, and it listens until you stop speaking.${state.keyShared ? " Another app uses this key too: while Desktop is on, only Vormir gets it." : ""}` : state.keyNow ? `Another app uses this key, so ${state.keyNow} works instead. Hold it and speak, then let go.` : "Another app uses this key. Pick another one."));
    return wrap;
  }

  function draw() {
    if (!state) return;
    const list = el("ul", "settings-list");
    list.append(...state.models.map(model));
    const parts = [el("p", "field-help", "Hold a key and tell Vormir what to do. Your voice is turned into words on this PC and never leaves it. What you ask for goes to Helios like a typed request, unless Vormir can do it by itself."), list];
    if (state.ready) {
      const s = state.settings;
      const test = el("div", "vx-voice-try");
      test.append(button(busy === "try" ? "Listening\u2026 say something" : "Try it", "btn-primary", async (b) => {
        if (busy) return;
        busy = "try"; say(""); draw();
        const heard = await desk.tryOnce();
        busy = "";
        say(heard ? `I heard: \u201c${heard}\u201d` : "I didn't hear anything. Check the microphone below.", heard ? "" : "error");
        draw();
      }));
      test.append(el("span", "field-help", "It only shows what it heard. Nothing is done."));
      const lang = state.languages.map((c) => [c, c === "auto" ? "Whatever I speak" : names.of(c)]);
      const mics = [["", "Windows' usual microphone"], ...state.microphones.map((m) => [m.id, m.name])], voices = [["", "Windows' usual voice"], ...state.voices.map((v) => [v.name, `${v.name} (${v.lang})`])];
      parts.push(test, keyPicker(),
        choose("mic", "Microphone", mics, s.microphone, (microphone) => save({ microphone })),
        choose("lang", "I speak", lang, s.language, (language) => save({ language }), "Requests done at once, without Helios, are understood in English."),
        choose("speak", "Read answers aloud", state.speakChoices.map((v) => [v, SPEAK[v]]), s.speak, (speak) => save({ speak })));
      if (s.speak !== "off") {
        parts.push(choose("voice", "Speaking voice", voices, s.voice, (voice) => save({ voice })), choose("rate", "How fast", PACES, s.rate, (rate) => save({ rate: Number(rate) })),
          button("Hear it", "btn-secondary btn-sm vx-voice-hear", () => desk.hearVoice(SAMPLE)));
      }
      parts.push(choose("wait", "Before something that can't be undone", COUNTDOWNS.map((n) => [n, n ? `Wait ${n} seconds, so I can cancel` : "Do it at once"]), s.countdown, (countdown) => save({ countdown: Number(countdown) }), "Only for what you say aloud, like \u201cshut down my PC\u201d, in case it was misheard."));
      if (!state.desktop) parts.push(el("p", "field-help", "The talk key works while Desktop is on."));
    }
    const had = document.activeElement && document.activeElement.id;
    body.replaceChildren(...parts);
    if (had && had.startsWith("set-voice-") && document.getElementById(had)) document.getElementById(had).focus();
  }

  async function refresh() { try { state = await desk.state(); draw(); } catch (err) { say(err.message, "error"); } }
  desk.onProgress((p) => {
    if (!state) return;
    const first = !state.installing;
    state.installing = p;
    const bar = body.querySelector(".vx-voice-progress");
    if (first || !bar) draw(); else { bar.max = p.total; bar.value = p.done; }
  });
  // The dialog is opened by main.js: fill this part each time it is.
  new MutationObserver(() => { if (dialog.open) { say(""); refresh(); } }).observe(dialog, { attributes: true, attributeFilter: ["open"] });
})();
