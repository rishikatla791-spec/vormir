/* The microphone and the speaking voice (voice.html, a window nobody sees).

   The microphone is open only while Vormir listens: from the key going down until it goes up, until the user has
   finished speaking, or while hands-free is on. Sound stays in memory, and only a clip with speech in it is handed on. */
(function () {
  "use strict";

  const vx = window.vxVoice, { Ear, samples, RATE } = window.VormirEar;
  const PAUSE_MS = 320;                  // quiet this long: what was said so far is already worth reading
  const TAIL_MS = 180;                   // the last sound of a word comes after the key goes up
  const LEVEL_MS = 70;
  const KEEP_MS = 600, FORGET_MS = 2500; // hands-free: silence isn't kept
  let mic = null;                        // { id, stream, context, ear, chunks, auto, stay, ... }
  let sound = null;                      // the sound system, made ready before it is needed: setting it up takes the first words
  let line = 0;                          // which thing is being said: an older one ending says nothing

  const close = (m) => { if (!m) return; m.closed = true; for (const t of m.stream ? m.stream.getTracks() : []) t.stop(); if (m.source) m.source.disconnect(); if (m.tap) m.tap.disconnect(); if (mic === m) { mic = null; if (sound) sound.then((c) => { if (!mic) c.suspend(); }).catch(() => {}); } };
  const fresh = (m) => { m.ear = new Ear(); m.chunks = []; m.told = 0; m.since = performance.now(); };

  function prepare() {
    if (!sound) {
      sound = (async () => { const c = new AudioContext({ sampleRate: RATE }); await c.audioWorklet.addModule("voice-tap.js"); return c; })();
      sound.catch(() => { sound = null; });                  // the next try starts afresh
    }
    return sound;
  }

  async function listen(o) {
    close(mic);
    const m = mic = { ...o, at: performance.now(), levelAt: 0 };
    fresh(m);
    try {
      const want = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      const open = (device) => navigator.mediaDevices.getUserMedia({ audio: device ? { ...want, deviceId: { exact: device } } : want });
      // The chosen microphone may be unplugged: then the usual one.
      const ready = prepare();
      ready.catch(() => {});
      const stream = await open(o.microphone).catch((err) => { if (o.microphone && /NotFound|Overconstrained/.test(err.name)) return open(""); throw err; });
      if (m.closed) { for (const t of stream.getTracks()) t.stop(); return; }
      m.stream = stream;
      stream.getAudioTracks()[0].addEventListener("ended", () => { if (!m.closed) { close(m); vx.tell({ type: "failed", id: m.id, why: "The microphone was unplugged." }); } });
      const context = await ready;
      if (m.closed) return;
      m.tap = new AudioWorkletNode(context, "vormir-tap", { numberOfOutputs: 0 });
      m.tap.port.onmessage = (e) => hear(m, e.data);
      m.source = context.createMediaStreamSource(stream);
      m.source.connect(m.tap);
      await context.resume();
    } catch (err) {
      if (m.closed) return;
      close(m);
      const why = { NotAllowedError: "Windows doesn't let Vormir use the microphone. Allow it in Settings, Privacy, Microphone.", NotFoundError: "No microphone was found.", NotReadableError: "Another app is holding the microphone." }[err.name];
      vx.tell({ type: "failed", id: m.id, why: why || `The microphone couldn't be opened: ${err.message}` });
    }
  }

  function hear(m, sound) {
    if (m.closed) return;
    if (!m.open) { m.open = true; m.since = performance.now(); vx.tell({ type: "open", id: m.id }); }
    m.chunks.push(sound);
    const level = m.ear.push(sound), { ear } = m, now = performance.now();
    if (now - m.levelAt > LEVEL_MS) { m.levelAt = now; vx.tell({ type: "level", id: m.id, level, spoke: ear.spoke }); }
    if (m.ending) { if (now >= m.ending) finish(m); return; }
    if (ear.spoke && ear.quietMs >= PAUSE_MS && ear.voicedMs > m.told) { m.told = ear.voicedMs; vx.tell({ type: "sofar", id: m.id, voicedMs: ear.voicedMs, samples: samples(m.chunks, ear.span) }); }
    const lasted = now - m.since;
    if (m.auto && ear.spoke && ear.quietMs >= m.endMs) finish(m);
    else if (m.auto && !m.stay && !ear.spoke && lasted > m.waitMs) finish(m);
    else if (lasted > m.maxMs && (ear.spoke || !m.stay)) finish(m);
    else if (m.stay && !ear.spoke && !ear.run && lasted > FORGET_MS) {
      const { room } = ear, keep = m.chunks.slice(-Math.ceil(KEEP_MS / 1000 * RATE / sound.length));
      fresh(m);
      m.ear.room = room;
      for (const c of keep) { m.chunks.push(c); m.ear.push(c); }
    }
  }

  function finish(m) {
    const { ear } = m, clip = { type: "clip", id: m.id, spoke: ear.spoke, voicedMs: ear.voicedMs, samples: ear.spoke ? samples(m.chunks, ear.span) : new Int16Array(0) };
    if (m.stay) { const { room } = ear; fresh(m); m.ear.room = room; } else close(m);
    vx.tell(clip);
  }

  /* --- speaking --------------------------------------------------------------- */
  // Only voices that are on this PC: the others send the words to a server.
  const voices = () => speechSynthesis.getVoices().filter((v) => v.localService);
  function shush() { line += 1; speechSynthesis.cancel(); }
  function speak({ id, text, voice, rate, language, volume = 1 }) {
    shush();
    const mine = line, all = voices(), u = new SpeechSynthesisUtterance(text);
    const pick = all.find((v) => v.name === voice) || all.find((v) => v.lang.toLowerCase().startsWith(language)) || all.find((v) => v.default) || all[0];
    const done = (why = "") => { if (mine === line) { line += 1; vx.tell({ type: "spoken", id, why }); } };
    if (!pick) { done("This PC has no voice to speak with."); return; }
    u.voice = pick;
    u.lang = pick.lang;
    u.rate = rate;
    u.volume = volume;
    u.onend = () => done();
    u.onerror = (e) => done(e.error);
    speechSynthesis.speak(u);
  }

  async function about() {
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    vx.tell({ type: "about", voices: voices().map((v) => ({ name: v.name, lang: v.lang })),
      microphones: devices.filter((d) => d.kind === "audioinput" && !/^(?:default|communications)$/.test(d.deviceId)).map((d) => ({ id: d.deviceId, name: d.label || "Microphone" })) });
  }
  speechSynthesis.addEventListener("voiceschanged", about);
  navigator.mediaDevices.addEventListener("devicechange", about);

  vx.onDo((o) => {
    const mine = mic && mic.id === o.id ? mic : null;
    if (o.do === "listen") listen(o);
    else if (o.do === "auto" && mine) { mine.auto = true; mine.since = performance.now(); }
    else if (o.do === "finish" && mine) { if (mine.open) mine.ending = performance.now() + TAIL_MS; else { close(mine); vx.tell({ type: "clip", id: o.id, spoke: false, voicedMs: 0, samples: new Int16Array(0) }); } }
    else if (o.do === "close") close(mic);
    else if (o.do === "speak") speak(o);
    else if (o.do === "shush") shush();
    else if (o.do === "about") about();
  });
  prepare().then((c) => { if (!mic) c.suspend(); }, () => {}).finally(() => { vx.tell({ type: "ready" }); about(); });
})();
