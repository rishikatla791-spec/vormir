/* The stone and its bar (bar.html): shows Helios's state and sends what the user asks. */
(function () {
  "use strict";

  const vx = window.vxBar;
  const $ = (id) => document.getElementById(id);
  const ask = $("ask"), word = $("word"), row = $("row"), stone = $("stone");
  const HINT = "Ask Helios to do anything on this PC";
  const stage = new window.VormirStage({ seat: $("seat"), canvas: $("view"), pill: $("pill"), row, ring: $("ring") });
  let state = { state: "ready", busy: false };

  // Send while there is something to send; otherwise Stop or Resume, when they apply.
  function buttons() {
    const typed = !!ask.value.trim();
    $("send").hidden = !typed;
    $("halt").hidden = typed || !state.busy;
    $("resume").hidden = typed || state.state !== "paused";
  }
  function render(s) {
    state = s;
    document.body.dataset.state = s.state;
    stage.state(s.state, s.stone, s.bye);
    // At rest, the mode that is on stands where "Ready" would.
    const label = s.way && s.state === "ready" ? s.way : s.label;
    if (word.textContent !== label) word.textContent = label;
    const v = s.voice || {}, talking = v.phase === "opening" || v.phase === "listening", mine = talking && !v.handsFree;
    document.body.dataset.voice = mine ? "listening" : talking ? "hands" : "";
    $("talk").setAttribute("aria-pressed", String(talking));
    $("talk").title = v.handsFree ? "Hands-free is on: say \u201cVormir\u201d first. Click to switch it off" : `Talk to Vormir${s.talkKey ? ` (hold ${s.talkKey})` : ""}`;
    const heard = mine ? v.words || (v.phase === "opening" ? "Opening the microphone\u2026" : "Say what you want") : v.phase === "hearing" ? v.words || "One moment\u2026" : "";
    const says = heard || s.acting || s.line;
    ask.placeholder = says || (s.busy ? "Working on it. Add anything here." : HINT);
    ask.title = says || "";
    row.classList.toggle("says", !!says);
    $("close").title = `Switch Desktop off${s.shortcut ? ` (${s.shortcut})` : ""}`;
    buttons();
  }

  vx.onState(render);
  vx.onLevel((l) => document.documentElement.style.setProperty("--level", l.toFixed(2)));
  vx.onOpen((open, quiet) => {
    stage.open(open);
    row.inert = !open;
    stone.setAttribute("aria-expanded", String(open));
    stone.setAttribute("aria-label", open ? "Close the bar" : "Ask Helios");
    if (open && !quiet) ask.focus();   // at once: typing before it has landed is not lost
    else if (!open) ask.blur();
  });
  vx.onShown((on) => stage.show(on));
  vx.onNear((on) => stage.point(on));
  stone.addEventListener("pointermove", (e) => stage.stroke(e.movementX, e.movementY));
  stone.addEventListener("click", () => vx.press());

  ask.addEventListener("input", buttons);
  ask.addEventListener("focus", () => vx.writing(true));
  ask.addEventListener("blur", () => vx.writing(false));
  $("pill").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = ask.value.trim();
    if (!text) return;
    ask.value = "";
    buttons();
    vx.ask(text);
  });
  ask.addEventListener("keydown", (e) => {
    // While an input method composes a character, Enter picks it and doesn't send.
    if (e.key === "Enter" && (e.isComposing || e.keyCode === 229)) e.preventDefault();
    if (e.key === "Escape") vx.leave();
  });
  $("talk").addEventListener("click", () => vx.talk());
  $("halt").addEventListener("click", () => vx.halt());
  $("resume").addEventListener("click", () => vx.resume());
  $("close").addEventListener("click", () => vx.close());
  $("open").addEventListener("click", () => vx.openApp());

  ask.placeholder = HINT;
})();
