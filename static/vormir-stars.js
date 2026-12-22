/* Vormir starfield (2026-12-22): a few realistic point-stars over the pure-black stage, with an
   occasional short, fast meteor that falls at a random place, angle and time. Transparent canvas,
   so the black itself is never touched. Scoped to html.vx; respects prefers-reduced-motion and
   pauses when the tab is hidden.

   Realism notes: stars are crisp points of light (not soft orbs) — a tight core plus a very small
   bloom; only the brightest few carry faint 4-point diffraction spikes, the way bright stars look
   through a real lens. The meteor is a tapered comet (sharp bright head, tail narrowing to a point
   and fading fast), kept short and quick so it reads as a real streak, not a drawn line. */
(() => {
  const root = document.documentElement;
  if (!root.classList.contains('vx')) return;
  if (window.__vxStars) return;
  window.__vxStars = true;

  const TAU = Math.PI * 2;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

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

  /* A real sky is mostly white with a few cool-blue and warm stars, lightly saturated. */
  function starColor() {
    const r = Math.random();
    if (r < 0.74) return '255,255,255';
    if (r < 0.90) return '205,216,255';
    return '255,228,201';
  }

  function build() {
    const area = window.innerWidth * window.innerHeight;
    const count = Math.max(16, Math.min(52, Math.round(area / 34000))); /* few, never a dense field */
    stars = [];
    for (let i = 0; i < count; i++) {
      const bright = Math.random() < 0.1;             /* only a handful of hero stars */
      stars.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: (bright ? rand(0.9, 1.25) : rand(0.45, 0.8)) * dpr,  /* crisp point, kept small */
        base: bright ? rand(0.6, 0.95) : rand(0.28, 0.62),
        amp: rand(0.05, 0.18),                        /* subtle twinkle, not a blink */
        ph: Math.random() * TAU,
        sp: rand(0.4, 1.0),
        col: starColor(),
        bright,
        spike: bright ? rand(5, 9) * dpr : 0          /* diffraction spike reach */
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
    nextShot = now + rand(22000, 48000); /* long, random gap — a rare, quiet event */
  }

  function spawnShot() {
    const dir = Math.random() < 0.5 ? 1 : -1;        /* down-right or down-left */
    const ang = rand(0.34, 0.5) * Math.PI;            /* gentle downward slant */
    shoot = {
      sx: dir === 1 ? rand(0.08, 0.5) * W : rand(0.5, 0.92) * W,
      sy: rand(0.12, 0.46) * H,
      ux: Math.cos(ang) * dir,                         /* unit direction of travel */
      uy: Math.sin(ang),
      dist: rand(120, 220) * dpr,                      /* SHORT range it actually crosses */
      len: rand(38, 68) * dpr,                         /* short tapered tail */
      hw: rand(0.75, 1.05) * dpr,                      /* head half-width for the comet taper */
      life: 0,
      dur: rand(1100, 1700),                           /* slow, so it glides smoothly */
      col: Math.random() < 0.85 ? '255,255,255' : '208,224,255'
    };
  }

  function spikeLine(x, y, ux, uy, len, w, col, a) {
    const g = ctx.createLinearGradient(x, y, x + ux * len, y + uy * len);
    g.addColorStop(0, `rgba(${col},${a})`);
    g.addColorStop(1, `rgba(${col},0)`);
    ctx.strokeStyle = g;
    ctx.lineWidth = w;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + ux * len, y + uy * len);
    ctx.stroke();
  }

  function drawStar(st, time) {
    const tw = st.base + Math.sin(time * 0.001 * st.sp + st.ph) * st.amp;
    const a = clamp(tw, 0.05, 1);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    /* tight bloom — small radius so it stays a point of light, never a soft orb */
    const halo = st.r * (st.bright ? 3 : 2);
    const g = ctx.createRadialGradient(st.x, st.y, 0, st.x, st.y, halo);
    g.addColorStop(0, `rgba(${st.col},${a * 0.55})`);
    g.addColorStop(0.55, `rgba(${st.col},${a * 0.1})`);
    g.addColorStop(1, `rgba(${st.col},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(st.x, st.y, halo, 0, TAU);
    ctx.fill();

    /* faint diffraction spikes on the brightest few */
    if (st.bright) {
      const sl = st.spike * (0.7 + 0.3 * (a / (st.base + st.amp)));
      const sa = a * 0.5;
      spikeLine(st.x, st.y, 1, 0, sl, 0.75 * dpr, st.col, sa);
      spikeLine(st.x, st.y, -1, 0, sl, 0.75 * dpr, st.col, sa);
      spikeLine(st.x, st.y, 0, 1, sl * 0.85, 0.75 * dpr, st.col, sa);
      spikeLine(st.x, st.y, 0, -1, sl * 0.85, 0.75 * dpr, st.col, sa);
    }

    /* crisp core */
    ctx.fillStyle = `rgba(${st.col},${Math.min(1, a + 0.2)})`;
    ctx.beginPath();
    ctx.arc(st.x, st.y, st.r, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawShot(dt, now) {
    const sh = shoot;
    sh.life += dt;
    const p = clamp(sh.life / sh.dur, 0, 1);
    const ease = 0.5 - 0.5 * Math.cos(Math.PI * p);        /* easeInOut — a smooth glide */
    const hx = sh.sx + sh.ux * sh.dist * ease;             /* head travels only `dist` */
    const hy = sh.sy + sh.uy * sh.dist * ease;
    const fin = clamp(p / 0.12, 0, 1);                     /* quick appear, no pop */
    const appear = fin * fin * (3 - 2 * fin);              /* smoothstep the fade-in */
    const decay = Math.pow(1 - p, 1.8);                    /* then dim smoothly to nothing */
    const alpha = appear * decay;                          /* bright at first, fading to invisible */
    const tx = hx - sh.ux * sh.len, ty = hy - sh.uy * sh.len;
    const px = -sh.uy, py = sh.ux;                          /* perpendicular, for the taper */

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    /* comet body: wide at the head, narrowing to a point at the tail */
    const grad = ctx.createLinearGradient(hx, hy, tx, ty);
    grad.addColorStop(0, `rgba(${sh.col},${0.8 * alpha})`);
    grad.addColorStop(0.4, `rgba(${sh.col},${0.14 * alpha})`);
    grad.addColorStop(1, `rgba(${sh.col},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(hx + px * sh.hw, hy + py * sh.hw);
    ctx.lineTo(hx - px * sh.hw, hy - py * sh.hw);
    ctx.lineTo(tx, ty);
    ctx.closePath();
    ctx.fill();

    /* sharp bright head */
    const hr = 1.8 * dpr;
    const hg = ctx.createRadialGradient(hx, hy, 0, hx, hy, hr);
    hg.addColorStop(0, `rgba(255,255,255,${alpha})`);
    hg.addColorStop(0.5, `rgba(${sh.col},${0.55 * alpha})`);
    hg.addColorStop(1, `rgba(${sh.col},0)`);
    ctx.fillStyle = hg;
    ctx.beginPath();
    ctx.arc(hx, hy, hr, 0, TAU);
    ctx.fill();
    ctx.restore();

    if (p >= 1) {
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
