/* Settings, Desktop (desktop app only): how Vormir works on the screen, notes for an app, what it is watching for,
   how long the last requests took, and a check that everything is ready. The app does the work (desktop/main.js). */
(function () {
  "use strict";

  const desk = window.vormirDesktop && window.vormirDesktop.desktop;
  const box = document.getElementById("set-desk"), body = document.getElementById("set-desk-body"), status = document.getElementById("set-desk-status");
  const dialog = document.getElementById("settings-dialog");
  if (!desk || !desk.about || !box || !body || !dialog) return;
  box.hidden = false;

  let state = null, report = "", checking = false;
  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function say(text, kind) { status.textContent = text; status.className = `settings-status${kind ? ` ${kind}` : ""}`; }
  const plain = (err) => String(err.message).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
  async function go(f, done) { try { state = await f(); say(done || ""); draw(); return true; } catch (err) { say(plain(err), "error"); return false; } }
  function button(text, cls, act) { const b = el("button", cls, text); b.type = "button"; b.addEventListener("click", act); return b; }
  const took = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

  function ways() {
    const wrap = el("div"), l = el("label", "field-label", "How it works on the screen"), s = el("select", "field"), now = state.ways.find((w) => w.way === state.way);
    s.id = "set-desk-way"; l.htmlFor = s.id;
    for (const w of state.ways) s.append(new Option(w.label, w.way, false, w.way === state.way));
    s.disabled = !state.enabled;
    s.addEventListener("change", () => go(() => desk.way(s.value)));
    wrap.append(l, s, el("p", "field-help", state.enabled ? `${now.says} You can also say \u201cguide mode\u201d or \u201cdrive mode\u201d. With a request, Helios is told which app and window you are in, except hidden apps.` : "Switch Desktop on to choose. It starts in Drive."));
    return wrap;
  }

  function sending() {
    const wrap = el("div"), l = el("label", "field-label", "Send messages to"), s = el("select", "field");
    s.id = "set-desk-send"; l.htmlFor = s.id;
    s.append(new Option("Only me", "me", false, state.onlyMe), new Option("People I name, when I ask for it", "others", false, !state.onlyMe));
    s.addEventListener("change", () => go(() => desk.onlyMe(s.value === "me"), "Saved."));
    wrap.append(l, s, el("p", "field-help", state.onlyMe ? "Nothing goes to anyone else from a chat or mail app, whoever asks for it." : "Only when you ask for it in your own words, and only to the person you name."));
    return wrap;
  }

  function notes() {
    const wrap = el("div"), list = el("ul", "settings-list");
    wrap.append(el("span", "field-label", "Notes for an app"), el("p", "field-help", "How you want things done there. Helios gets them only when that app is in front, or you name it."));
    for (const a of state.notes) for (const [i, text] of a.notes.entries()) {
      const li = el("li"), t = el("div", "settings-row-text", text);
      t.append(el("span", "settings-row-sub", a.app));
      const b = button("Forget", "btn-ghost btn-sm", () => go(() => desk.forgetNote(a.app, i), "Forgotten."));
      b.setAttribute("aria-label", `Forget the note for ${a.app}: ${text}`);
      li.append(t, b);
      list.append(li);
    }
    if (state.notes.length) wrap.append(list);
    const row = el("div", "vx-desk-add"), app = el("input", "field"), text = el("input", "field");
    app.placeholder = "App, like Gmail"; app.maxLength = 60; app.setAttribute("aria-label", "App");
    text.placeholder = "Sign off with Best"; text.maxLength = 300; text.setAttribute("aria-label", "What to remember there");
    const add = async () => { if (!app.value.trim() || !text.value.trim()) { say("Write the app and the note.", "error"); return; } await go(() => desk.note(app.value, text.value), "Saved."); };
    // Enter here adds the note; it doesn't save and close the settings.
    for (const f of [app, text]) f.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); add(); } });
    row.append(app, text, button("Add", "btn-secondary", add));
    wrap.append(row);
    return wrap;
  }

  function lines(title, rows) {
    const wrap = el("div"), list = el("ul", "settings-list");
    for (const [a, b] of rows) { const li = el("li"); li.append(el("span", "settings-row-text", a)); if (b) li.append(el("span", "vx-desk-took", b)); list.append(li); }
    wrap.append(el("span", "field-label", title), list);
    return wrap;
  }

  function check() {
    const wrap = el("div", "vx-desk-check"), b = button(checking ? "Checking\u2026" : "Check my setup", "btn-secondary", async () => {
      if (checking) return;
      checking = true; report = ""; draw();
      try { report = await desk.check(); } catch (err) { report = plain(err); }
      checking = false; draw();
    });
    b.disabled = checking;
    wrap.append(b);
    if (report) { const p = el("p", "vx-desk-report", report); p.setAttribute("role", "status"); wrap.append(p); }
    return wrap;
  }

  function draw() {
    if (!state) return;
    body.replaceChildren(ways(), sending(), notes(),
      ...(state.watches.length ? [lines("Watching for", state.watches.map((w) => [w]))] : []),
      ...(state.times.length ? [lines("The last requests", state.times.map((t) => [t.text, `${t.by}, ${took(t.heard + t.ms)}`]))] : []), check());
  }
  new MutationObserver(() => { if (dialog.open) { report = ""; go(() => desk.about()); } }).observe(dialog, { attributes: true, attributeFilter: ["open"] });
})();
