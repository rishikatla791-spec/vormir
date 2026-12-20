/* Is anyone speaking? Told from the sound alone, in the voice window (voice.js) and in tests.

   The engine makes up words when nobody spoke, so only sound with speech in it is ever sent to it, with the silence
   round it cut off. An Ear learns how loud the room is and counts what is clearly louder. */
(function (root) {
  "use strict";

  const RATE = 16000, FRAME = 320;       // 20 ms
  const QUIET = 0.006;                   // softer than this is never speech
  const OVER = 3.2;                      // speech is this many times louder than the room
  const ROOM_UP = 1.02, ROOM_DOWN = 0.7; // how fast the room's loudness is learned, louder and softer
  const LOUDEST_ROOM = 0.05;
  const RUN = 4;                         // frames in a row that make it speech, not a click
  const ENOUGH_MS = 160;                 // speech shorter than this is a cough or a key
  const PAD_MS = 240;

  class Ear {
    constructor() { Object.assign(this, { room: QUIET / OVER, run: 0, frames: 0, voiced: 0, first: -1, last: -1, level: 0, rest: new Float32Array(0) }); }

    /** More sound (Float32, 16 kHz). Answers how loud it is now, 0 to 1. */
    push(sound) {
      const all = new Float32Array(this.rest.length + sound.length);
      all.set(this.rest); all.set(sound, this.rest.length);
      let at = 0;
      for (; at + FRAME <= all.length; at += FRAME) this._frame(all.subarray(at, at + FRAME));
      this.rest = all.slice(at);
      return this.level;
    }
    _frame(f) {
      let sum = 0;
      for (const v of f) sum += v * v;
      const loud = Math.sqrt(sum / f.length), speech = loud > Math.max(QUIET, this.room * OVER);
      if (!speech) this.room = Math.min(LOUDEST_ROOM, Math.max(loud, 0.0005) < this.room ? this.room * ROOM_DOWN + loud * (1 - ROOM_DOWN) : this.room * ROOM_UP);
      this.run = speech ? this.run + 1 : 0;
      if (this.run >= RUN) {
        if (this.first < 0) this.first = this.frames - RUN + 1;
        this.voiced += this.run === RUN ? RUN : 1;
        this.last = this.frames;
      }
      this.level = this.level * 0.6 + Math.min(1, loud * 9) * 0.4;
      this.frames += 1;
    }

    get voicedMs() { return this.voiced * 20; }
    get spoke() { return this.voicedMs >= ENOUGH_MS; }
    /** How long it has been quiet since the last speech. */
    get quietMs() { return this.last < 0 ? 0 : (this.frames - 1 - this.last) * 20; }
    /** Where the speech is, in samples: [from, to]. */
    get span() {
      const pad = Math.round(PAD_MS / 1000 * RATE);
      return this.first < 0 ? [0, 0] : [Math.max(0, this.first * FRAME - pad), (this.last + 1) * FRAME + pad];
    }
  }

  /** Float32 sound as 16-bit samples. */
  function samples(chunks, [from, to]) {
    const total = chunks.reduce((n, c) => n + c.length, 0), end = Math.min(total, to), out = new Int16Array(Math.max(0, end - from));
    let at = 0;
    for (const c of chunks) {
      for (let i = Math.max(0, from - at); i < c.length && at + i < end; i += 1) out[at + i - from] = Math.max(-1, Math.min(1, c[i])) * 32767;
      at += c.length;
    }
    return out;
  }

  const api = { Ear, samples, RATE };
  if (typeof module === "object" && module.exports) module.exports = api; else root.VormirEar = api;
})(this);
