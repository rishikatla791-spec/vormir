/* The approval card: fills in what Helios wants to do, and sends back the answer once. */
(function () {
  "use strict";
  const hud = window.vxHud;
  const $ = (id) => document.getElementById(id);
  let answered = false;

  function answer(allow) {
    if (answered) return;
    answered = true;
    document.querySelector(".card").classList.add("out");
    hud.decide(allow);
  }

  hud.onEvent((ev) => {
    if (!ev || ev.type !== "ask") return;
    $("ask").textContent = ev.title || "take a step on this PC";
    $("why").textContent = ev.reason || "";
    document.documentElement.style.setProperty("--secs", `${Math.max(1, Number(ev.seconds) || 90)}s`);
    if (ev.heard) { $("who").textContent = "You said"; $("deny").textContent = "Cancel"; $("allow").textContent = ev.countdown ? "Do it now" : "Do it"; $("stop").hidden = true; }
  });
  $("allow").addEventListener("click", () => answer(true));
  $("deny").addEventListener("click", () => answer(false));
  $("stop").addEventListener("click", () => { answer(false); hud.stop(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") answer(false); });
})();
