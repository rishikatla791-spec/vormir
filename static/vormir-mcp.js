/* MCP servers (2026-12-29): the second part of the Connectors panel.

   Any server that speaks the Model Context Protocol can be added: by its address, by a command (a program on this PC,
   desktop app only), or by the JSON its README gives. Helios can use its tools from the next message.

   A server that wants a sign-in opens its own page in the user's browser; this panel watches until it is connected.
   One that lets nobody register by themselves (GitHub) asks for the user's own app, or takes a token instead.
   Everything a server says about itself is shown as text, never as HTML.
   Server: app.py (/api/connectors/mcp...), mcp_servers.py. The panel itself: vormir-connectors.js. */
(function () {
  "use strict";

  const panelOf = window.vormirConnectors;
  const box = document.querySelector("#vx-mcp");
  if (!panelOf || !box) return;
  const { api, el, openPage, toast } = panelOf;

  const URL_ = "/api/connectors/mcp";
  const WATCH_MS = 3000;
  const WATCH_FOR_MS = 5 * 60 * 1000;
  const SHOWN_TOOLS = 40;
  const state = { servers: [], presets: [], desktop: false, loaded: false, adding: false, open: "", form: "", busy: "", draft: { text: "", token: "" } };
  let watching = 0;

  const button = (label, cls, act) => {
    const b = el("button", "vx-sc-act" + (cls ? " " + cls : ""), label);
    b.type = "button";
    b.addEventListener("click", (e) => { e.stopPropagation(); act(b); });
    return b;
  };
  const input = (placeholder, { secret = false, value = "", rows = 0 } = {}) => {
    const i = el(rows ? "textarea" : "input");
    i.placeholder = placeholder; i.setAttribute("aria-label", placeholder); i.autocomplete = "off"; i.spellcheck = false; i.value = value;
    if (rows) i.rows = rows; else i.type = secret ? "password" : "text";
    return i;
  };
  const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

  /* --- drawing ------------------------------------------------------------ */
  function render() {
    // Focus is kept over a redraw, so the keyboard doesn't lose its place.
    const at = box.contains(document.activeElement) ? document.activeElement.dataset.k : "";
    panelOf.extra(state.servers.filter((s) => s.state === "ok").length);
    box.textContent = "";
    const head = el("div", "vx-mcp-head");
    head.appendChild(el("b", null, "MCP servers"));
    if (!state.adding) {
      const add = button("Add", "is-quiet", () => { state.adding = true; state.open = ""; render(); focusOn("text"); box.scrollIntoView({ block: "end" }); });
      add.dataset.k = "add";
      head.appendChild(add);
    }
    box.appendChild(head);
    if (!state.servers.length && !state.adding && state.loaded) box.appendChild(el("p", "vx-mcp-none", "Give Helios new tools: your docs, tasks, databases, or a server of your own."));
    const list = el("ul", "vx-mcp-list");
    for (const s of state.servers) list.appendChild(row(s));
    box.appendChild(list);
    if (state.adding) box.appendChild(addForm());
    if (at) focusOn(at);
  }
  function focusOn(k) { const n = [...box.querySelectorAll("[data-k]")].find((x) => x.dataset.k === k); if (n) n.focus(); }

  function row(s) {
    const li = el("li", "vx-sc-row vx-mcp-row " + (s.state === "ok" ? "is-on" : "is-off"));
    const main = el("div", "vx-sc-main");
    const open = state.open === s.id;
    const name = el("button", "vx-mcp-name");
    name.type = "button";
    name.dataset.k = "row-" + s.id;
    name.setAttribute("aria-expanded", String(open));
    const logo = el("span", "vx-sc-logo vx-mcp-logo", (s.name.match(/[\p{L}\p{N}]/u) || ["?"])[0].toUpperCase());
    logo.setAttribute("aria-hidden", "true");
    name.append(logo, el("span", "vx-sc-name", s.name));
    name.title = s.where;
    name.addEventListener("click", () => { state.open = open ? "" : s.id; state.form = ""; render(); });
    main.appendChild(name);
    if (state.busy === s.id) main.appendChild(el("span", "vx-sc-na", "Connecting\u2026"));
    else if (s.state === "ok") main.appendChild(el("span", "vx-sc-state", plural(s.tools.length, "tool")));
    else if (s.state === "sign_in") main.appendChild(button("Sign in", "", () => signIn(s)));
    else main.appendChild(el("span", "vx-mcp-bad", "Not working"));
    li.appendChild(main);
    if (open || state.form === s.id) li.appendChild(details(s));
    return li;
  }

  function details(s) {
    const d = el("div", "vx-sc-form vx-mcp-more");
    if (s.error) d.appendChild(el("p", "vx-sc-err", s.error));
    if (state.form === s.id) return appForm(s, d);
    d.appendChild(el("code", null, s.where));
    if (s.tools.length) {
      const tools = el("ul", "vx-mcp-tools");
      for (const t of s.tools.slice(0, SHOWN_TOOLS)) { const li = el("li", null, t.name); li.title = t.about; tools.appendChild(li); }
      if (s.tools.length > SHOWN_TOOLS) tools.appendChild(el("li", null, `and ${s.tools.length - SHOWN_TOOLS} more`));
      d.appendChild(tools);
    }
    if (s.state === "sign_in" && s.kind === "http") d.appendChild(tokenField(s));
    const act = el("div", "vx-sc-form-row");
    act.append(button("Remove", "is-quiet", (b) => remove(s, b)), button("Check again", "is-quiet", () => refresh(s)));
    d.appendChild(act);
    return d;
  }

  // Its own app at the service (GitHub), or a token of theirs instead.
  function appForm(s, d) {
    d.appendChild(el("p", null, "This service needs an app of your own. Create one in its developer settings with this callback address:"));
    d.appendChild(el("code", null, s.redirect || ""));
    const id = input("Client ID"), secret = input("Client secret (if it gives one)", { secret: true });
    d.append(id, secret, submitRow("Save and sign in", async () => {
      await api(`${URL_}/${encodeURIComponent(s.id)}/client`, { client_id: id.value.trim(), client_secret: secret.value.trim() });
      state.form = "";
      await signIn(s);
    }, () => { state.form = ""; render(); }), el("p", null, "Or skip the app:"), tokenField(s));
    return d;
  }

  function tokenField(s) {
    const wrap = el("form", "vx-mcp-token");
    const t = input("Paste a token instead", { secret: true });
    const go = el("button", "vx-sc-act", "Use");
    go.type = "submit";
    const err = el("p", "vx-sc-err");
    err.hidden = true;
    wrap.append(t, go, err);
    wrap.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!t.value.trim()) return;
      go.disabled = true; err.hidden = true;
      try { await api(URL_, { text: s.where, token: t.value.trim(), name: s.name }); state.form = ""; toast(`${s.name} is connected.`); await load(); }
      catch (ex) { err.hidden = false; err.textContent = ex.message; go.disabled = false; }
    });
    return wrap;
  }

  function submitRow(label, work, cancel, said) {
    const wrap = el("div", "vx-mcp-submit");
    const err = el("p", "vx-sc-err");
    err.hidden = !said;
    err.textContent = said || "";
    err.setAttribute("role", "alert");
    const line = el("div", "vx-sc-form-row");
    const save = button(label, "", async () => {
      save.disabled = true; err.hidden = true;
      try { await work(save); } catch (ex) { err.hidden = false; err.textContent = ex.message; }
      save.disabled = false; save.textContent = label;
    });
    line.append(button("Cancel", "is-quiet", cancel), save);
    wrap.append(err, line);
    return wrap;
  }

  function addForm() {
    const f = el("div", "vx-sc-form");
    const text = input(state.desktop ? "Address, command, or JSON from a README" : "Address, or JSON from a README", { rows: 3, value: state.draft.text });
    text.dataset.k = "text";
    const token = input("Access token, if it needs one", { secret: true, value: state.draft.token });
    token.dataset.k = "token";
    text.addEventListener("input", () => { state.draft.text = text.value; });
    token.addEventListener("input", () => { state.draft.token = token.value; });
    const submit = submitRow("Connect", async (save) => {
      const what = text.value.trim();
      if (!what) throw new Error("Paste a server's address, its command, or the JSON from its README.");
      save.textContent = "Connecting\u2026";
      const slow = setTimeout(() => { save.textContent = "Starting it\u2026"; }, 5000);
      try { added(await api(URL_, { text: what, token: token.value.trim() })); }
      catch (ex) {
        // One of several may have been added before another failed: show it, and keep what was typed.
        const got = await api(URL_).catch(() => null);
        if (!got || got.servers.length === state.servers.length) throw ex;
        state.servers = got.servers;
        state.draft.error = ex.message;
        render();
      } finally { clearTimeout(slow); }
    }, () => { state.adding = false; state.draft = { text: "", token: "" }; render(); focusOn("add"); }, state.draft.error);
    state.draft.error = "";
    text.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !text.value.trim().startsWith("{")) { e.preventDefault(); submit.querySelector(".vx-sc-act:not(.is-quiet)").click(); } });
    f.append(text, token, submit);
    const have = new Set(state.servers.map((s) => s.where));
    const left = state.presets.filter((p) => !have.has(p.url));
    if (left.length) {
      f.appendChild(el("p", null, "Or one of these:"));
      const chips = el("div", "vx-mcp-chips");
      for (const p of left) {
        const c = el("button", "vx-mcp-chip", p.name);
        c.type = "button";
        c.title = p.about + (p.auth === "oauth" ? " (you sign in there)" : " (no account needed)");
        c.addEventListener("click", async () => {
          chips.querySelectorAll("button").forEach((b) => { b.disabled = true; });
          c.textContent = "Connecting\u2026";
          try { added(await api(URL_, { text: p.url, name: p.name })); } catch (ex) { toast(ex.message, "error"); render(); }
        });
        chips.appendChild(c);
      }
      f.appendChild(chips);
    }
    return f;
  }

  /* --- actions ------------------------------------------------------------ */
  function added({ servers }) {
    state.adding = false;
    state.draft = { text: "", token: "" };
    const ids = new Set(servers.map((s) => s.id));
    state.servers = [...state.servers.filter((s) => !ids.has(s.id)), ...servers];
    render();
    const ready = servers.filter((s) => s.state === "ok"), first = servers.find((s) => s.state === "sign_in");
    if (ready.length) toast(`${ready.map((s) => s.name).join(", ")}: ${plural(ready.reduce((n, s) => n + s.tools.length, 0), "tool")} ready for Helios.`);
    if (first) signIn(first);
  }

  async function signIn(s) {
    state.busy = s.id;
    render();
    try {
      const res = await api(`${URL_}/${encodeURIComponent(s.id)}/connect`, {});
      if (res.needs) { state.form = s.id; s.redirect = res.redirect_uri; return; }
      openPage(res.open);
      toast(`Sign in to ${s.name} in your browser. Vormir connects when you're done.`);
      watch(s.id);
    } catch (ex) {
      toast(ex.message, "error");
      state.open = s.id;                  // where a token can be pasted instead
    } finally {
      state.busy = "";
      render();
    }
  }

  async function refresh(s) {
    state.busy = s.id;
    render();
    try { await api(`${URL_}/${encodeURIComponent(s.id)}/refresh`, {}); } catch (ex) { toast(ex.message, "error"); }
    state.busy = "";
    await load();
  }

  async function remove(s, b) {
    b.disabled = true;
    try { await api(`${URL_}/${encodeURIComponent(s.id)}/remove`, {}); state.open = ""; toast(`${s.name} removed.`); } catch (ex) { toast(ex.message, "error"); }
    await load();
  }

  function watch(id) {
    clearInterval(watching);
    const until = Date.now() + WATCH_FOR_MS;
    watching = setInterval(async () => {
      if (Date.now() > until) { clearInterval(watching); return; }
      const got = await api(URL_).catch(() => null);
      const s = got && got.servers.find((x) => x.id === id);
      if (got && !s) { clearInterval(watching); return; }
      if (!s || s.state !== "ok") return;
      clearInterval(watching);
      state.servers = got.servers;
      render();
      toast(`${s.name} is connected: ${plural(s.tools.length, "tool")} ready for Helios.`);
    }, WATCH_MS);
  }

  async function load() {
    try {
      const got = await api(URL_);
      Object.assign(state, { servers: got.servers, presets: got.presets, desktop: got.desktop, loaded: true });
      box.hidden = false;
      // What is being typed is never taken away by a redraw.
      if (!(state.adding && box.contains(document.activeElement))) render();
    } catch (ex) {
      if (!state.loaded) box.hidden = true;             // switched off on this server
    }
  }

  document.addEventListener("vormir:connectors", (e) => { if (e.detail.open) load(); else if (!state.draft.text) { state.adding = false; state.form = ""; state.open = ""; } });
  load();
})();
