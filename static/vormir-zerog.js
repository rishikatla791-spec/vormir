/* Vormir zero-gravity (2026-12-22): the UI stops feeling bolted down — buttons, the sidebar items,
   the composer and the chrome drift and bob on their own slow paths, as if weightless. Pure transforms
   (translate + a hair of rotation), so layout and clicks are untouched. Scoped to html.vx; off under
   prefers-reduced-motion; pauses when the tab is hidden. Toggle live with window.vxZeroG.stop()/start(),
   or disable permanently by adding the class "no-zerog" to <html>. */
(() => {
  const root = document.documentElement;
  if (!root.classList.contains('vx')) return;
  if (root.classList.contains('no-zerog')) return;
  if (window.__vxZeroG) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const TAU = Math.PI * 2;
  const rand = (a, b) => a + Math.random() * (b - a);

  /* Leaf controls only — nothing here contains another floater, so motion never compounds. */
  const SEL = [
    '.vx-tb', '.vx-home', '.side-link', '.chat-item', '.vx-new',
    '.user-btn', '#nav-settings', '.composer-card', '.rail-new'
  ].join(',');

  const floaters = new Map(); /* el -> drift params */
  let raf = 0, last = 0, running = false;

  function add(el) {
    if (floaters.has(el)) return;
    floaters.set(el, {
      ax: rand(4, 8), ay: rand(4, 8), ar: rand(0.4, 1.1),   /* amplitudes: px, px, deg */
      tx: rand(5, 10), ty: rand(5, 10), tr: rand(6, 12),    /* periods in seconds */
      px: Math.random() * TAU, py: Math.random() * TAU, pr: Math.random() * TAU
    });
    el.style.willChange = 'transform';
  }

  function scan() {
    document.querySelectorAll(SEL).forEach(add);
  }

  function frame(now) {
    last = now;
    const s = now / 1000;
    floaters.forEach((p, el) => {
      if (!el.isConnected) { floaters.delete(el); return; }
      const x = Math.sin((s / p.tx) * TAU + p.px) * p.ax;
      const y = Math.sin((s / p.ty) * TAU + p.py) * p.ay;
      const r = Math.sin((s / p.tr) * TAU + p.pr) * p.ar;
      el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${r.toFixed(2)}deg)`;
    });
    raf = requestAnimationFrame(frame);
  }

  function start() {
    if (running) return;
    running = true;
    scan();
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    running = false;
    cancelAnimationFrame(raf);
    raf = 0;
    floaters.forEach((p, el) => {
      el.style.transform = '';
      el.style.willChange = '';
    });
  }

  /* pick up controls the app adds later (sidebar chats, etc.) */
  const rescan = setInterval(() => { if (running) scan(); }, 2000);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(raf); raf = 0; }
    else if (running) raf = requestAnimationFrame(frame);
  });

  window.vxZeroG = {
    start,
    stop() { stop(); clearInterval(rescan); },
    get on() { return running; }
  };
  window.__vxZeroG = true;

  start();
})();
