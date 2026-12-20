/* Helios's pointer over the screen: it glides to each click, with a small ring where
   it lands, and a line for a drag. When the user asks where something is, or in guide mode, it
   marks the place: a circle, a box, an arrow or a point, with a short label (see overlay.css). */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const fx = $("fx"), ghost = $("ghost");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const HIDE_MS = 1800, FX_MS = 1200, TO_DRAG_MS = 100, DRAG_MS = 420;

  let pos = { x: innerWidth / 2, y: innerHeight / 2 };
  let frame = 0, hideTimer = 0;

  const ease = (t) => 1 - Math.pow(1 - t, 3);
  function showGhost() {
    ghost.classList.add("on");
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => ghost.classList.remove("on"), HIDE_MS);
  }
  function glide(x, y, ms, onFrame) {
    cancelAnimationFrame(frame);
    const from = { ...pos };
    const t0 = performance.now();
    return new Promise((resolve) => {
      const step = (now) => {
        const t = reduce || !ms ? 1 : Math.max(0, Math.min(1, (now - t0) / ms));
        const e = ease(t);
        pos = { x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e };
        ghost.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
        if (onFrame) onFrame(pos);
        if (t < 1) frame = requestAnimationFrame(step); else resolve();
      };
      frame = requestAnimationFrame(step);
    });
  }
  function add(el) { fx.appendChild(el); setTimeout(() => el.remove(), FX_MS); }
  function ripple(x, y) {
    if (reduce) return;
    const el = document.createElement("div");
    el.className = "ripple";
    Object.assign(el.style, { left: `${Math.round(x)}px`, top: `${Math.round(y)}px` });
    add(el);
  }

  const MARK_MS = 12000, PAD = 8, GAP = 10, ARROW = 74, EDGE = 12;
  let marks = [];
  function unmark() { for (const m of marks) { clearTimeout(m.timer); m.el.remove(); } marks = []; }
  function mark(ev) {
    const el = document.createElement("div"), w = ev.x2 - ev.x, h = ev.y2 - ev.y, cx = ev.x + w / 2, cy = ev.y + h / 2, point = ev.shape === "point" || w < 2;
    el.className = `mark is-${point ? "point" : ev.shape}`;
    const ring = document.createElement("i");
    const box = point ? [cx - 13, cy - 13, 26, 26] : [ev.x - PAD, ev.y - PAD, w + PAD * 2, h + PAD * 2];
    Object.assign(ring.style, { left: `${box[0]}px`, top: `${box[1]}px`, width: `${box[2]}px`, height: `${box[3]}px` });
    if (ev.shape !== "arrow" || point) el.append(ring);
    // The label goes below, or above when there is no room.
    const label = document.createElement("span");
    if (ev.number) { const n = document.createElement("b"); n.textContent = ev.number; label.append(n); }
    label.append(String(ev.label || "").slice(0, 90));
    el.append(label);
    fx.appendChild(el);
    const size = label.getBoundingClientRect(), far = ev.shape === "arrow" && !point ? ARROW : 0, below = box[1] + box[3] + GAP + far + size.height < innerHeight - EDGE;
    const top = below ? box[1] + box[3] + GAP + far : Math.max(EDGE, box[1] - GAP - far - size.height), left = Math.max(EDGE, Math.min(innerWidth - EDGE - size.width, cx - size.width / 2));
    Object.assign(label.style, { left: `${left}px`, top: `${top}px` });
    if (far) {
      const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), line = document.createElementNS(ns, "path");
      const from = [left + size.width / 2, below ? top - 4 : top + size.height + 4], to = [cx, below ? box[1] + box[3] - 2 : box[1] + 2], turn = Math.atan2(to[1] - from[1], to[0] - from[0]);
      const tip = (a) => `M${to[0]} ${to[1]}L${to[0] - 13 * Math.cos(turn + a)} ${to[1] - 13 * Math.sin(turn + a)}`;
      line.setAttribute("d", `M${from[0]} ${from[1]}L${to[0]} ${to[1]}${tip(0.5)}${tip(-0.5)}`);
      svg.append(line); el.append(svg);
    }
    marks.push({ el, timer: setTimeout(() => { el.remove(); marks = marks.filter((m) => m.el !== el); }, MARK_MS) });
  }

  const handlers = {
    mark, clear: unmark,
    async pointer(ev) {
      unmark();
      showGhost();
      await glide(ev.x, ev.y, ev.ms);
      if (ev.kind !== "move") ripple(ev.x, ev.y);
    },
    async drag(ev) {
      showGhost();
      await glide(ev.x1, ev.y1, TO_DRAG_MS);
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg"), line = document.createElementNS(ns, "line");
      svg.setAttribute("class", "drag");
      for (const [k, v] of Object.entries({ x1: ev.x1, y1: ev.y1, x2: ev.x1, y2: ev.y1 })) line.setAttribute(k, v);
      svg.appendChild(line);
      add(svg);
      await glide(ev.x2, ev.y2, DRAG_MS, (p) => { line.setAttribute("x2", p.x); line.setAttribute("y2", p.y); });
      ripple(ev.x2, ev.y2);
    },
  };
  window.vxHud.onEvent((ev) => { const f = ev && handlers[ev.type]; if (f) f(ev); });
})();
