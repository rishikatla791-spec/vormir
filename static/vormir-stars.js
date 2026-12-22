/* Vormir starfield (2026-12-22): a few realistic stars over the pure-black stage, plus an
   occasional shooting star that falls at a random place, a random angle and a random time.
   Transparent canvas, so the black itself is never touched. Scoped to html.vx; respects
   prefers-reduced-motion and pauses when the tab is hidden. */
(() => {
  const root = document.documentElement;
  if (!root.classList.contains('vx')) return;
  if (window.__vxStars) return;
  window.__vxStars = true;

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rand = (a, b) => a + Math.random() * (b - a);

  const cv = document.createElement('canvas');
  cv.id = 'vx-stars';
  cv.setAttribute('aria-hidden', 'true');
  const s = cv.style;
  s.position = 'fixed';
  s.left = '0';
  s.top = '0';
  s.width = '100%';
  s.height = '100%';
  s.zIndex = '-1';          /* over the html's black, under the whole app UI */
  s.pointerEvents = 'none';
  (function mount() {
    if (document.body) document.body.appendChild(cv);
    else requestAnimationFrame(mount);
  })();

  const ctx = cv.getContext('2d');
  let W = 0, H = 0, dpr = 1, stars = [], shoot = null, nextShot = 0, raf = 0, last = 0;

  /* A real sky is mostly white with a few cool-blue and warm stars. */
  function starColor() {
    const r = Math.random();
    if (r < 0.72) return '255,255,255';
    if (r < 0.90) return '201,214,255';
    return '255,224,194';
  }

  function build() {
    const area = window.innerWidth * window.innerHeight;
    const count = Math.max(16, Math.min(54, Math.round(area / 34000))); /* few, never a dense field */
    stars = [];
    for (let i = 0; i < count; i++) {
      const big = Math.random() < 0.13;
      stars.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: (big ? rand(1.1, 1.7) : rand(0.5, 0.95)) * dpr,
        base: big ? rand(0.55, 0.9) : rand(0.2, 0.55),
        amp: rand(0.05, 0.2),            /* subtle twinkle, not a disco */
        ph: Math.random() * Math.PI * 2,
        sp: rand(0.4, 1.1),
        col: starColor(),
        glow: big
      });
    }
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = cv.width = Math.round(window.innerWidth * dpr);
    H = cv.height = Math.round(window.innerHeight * dpr);
    build();
  }

  function scheduleShot(now) {
    nextShot = now + rand(5000, 14000); /* rare + random, so it feels like a real event */
  }

  function spawnShot() {
    const dir = Math.random() < 0.5 ? 1 : -1;        /* down-right or down-left */
    const ang = rand(0.28, 0.52) * Math.PI;           /* downward slant */
    const speed = rand(0.9, 1.6) * dpr;               /* px/ms */
    const len = rand(150, 300) * dpr;                 /* trail length */
    shoot = {
      x: dir === 1 ? rand(-0.1, 0.5) * W : rand(0.5, 1.1) * W,
      y: rand(-0.05, 0.35) * H,
      vx: Math.cos(ang) * speed * dir,
      vy: Math.sin(ang) * speed,
      len,
      life: 0,
      dur: rand(650, 1050),
      col: Math.random() < 0.85 ? '255,255,255' : '201,222,255'
    };
  }

  function drawStar(st, time) {
    const tw = st.base + Math.sin(time * 0.001 * st.sp + st.ph) * st.amp;
    const a = Math.max(0.04, Math.min(1, tw));
    if (st.glow) {
      const g = ctx.createRadialGradient(st.x, st.y, 0, st.x, st.y, st.r * 6);
      g.addColorStop(0, `rgba(${st.col},${a * 0.5})`);
      g.addColorStop(1, `rgba(${st.col},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(st.x, st.y, st.r * 6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = `rgba(${st.col},${a})`;
    ctx.beginPath();
    ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawShot(dt, now) {
    const sh = shoot;
    sh.life += dt;
    sh.x += sh.vx * dt;
    sh.y += sh.vy * dt;
    const p = sh.life / sh.dur;
    const alpha = p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85; /* ease in, long fade out */
    const mag = Math.hypot(sh.vx, sh.vy) || 1;
    const tx = sh.x - (sh.vx / mag) * sh.len;
    const ty = sh.y - (sh.vy / mag) * sh.len;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const grad = ctx.createLinearGradient(sh.x, sh.y, tx, ty);
    grad.addColorStop(0, `rgba(${sh.col},${0.9 * alpha})`);
    grad.addColorStop(0.35, `rgba(${sh.col},${0.22 * alpha})`);
    grad.addColorStop(1, `rgba(${sh.col},0)`);
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeStyle = grad;
    ctx.beginPath();
    ctx.moveTo(sh.x, sh.y);
    ctx.lineTo(tx, ty);
    ctx.stroke();

    const hg = ctx.createRadialGradient(sh.x, sh.y, 0, sh.x, sh.y, 3.5 * dpr);
    hg.addColorStop(0, `rgba(${sh.col},${0.95 * alpha})`);
    hg.addColorStop(1, `rgba(${sh.col},0)`);
    ctx.fillStyle = hg;
    ctx.beginPath();
    ctx.arc(sh.x, sh.y, 3.5 * dpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (p >= 1 || sh.x < -sh.len || sh.x > W + sh.len || sh.y > H + sh.len) {
      shoot = null;
      scheduleShot(now);
    }
  }

  function frame(now) {
    const dt = Math.min(60, now - last);
    last = now;
    ctx.clearRect(0, 0, W, H);
    for (const st of stars) drawStar(st, now);
    if (!shoot && now >= nextShot) spawnShot();
    if (shoot) drawShot(dt, now);
    raf = requestAnimationFrame(frame);
  }

  function start() {
    if (raf) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    cancelAnimationFrame(raf);
    raf = 0;
  }

  window.addEventListener('resize', resize, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else if (!reduce) start();
  });

  resize();
  scheduleShot(performance.now());
  if (reduce) {
    ctx.clearRect(0, 0, W, H);
    for (const st of stars) drawStar(st, 0); /* static, subtle stars; no motion */
  } else {
    start();
  }
})();
