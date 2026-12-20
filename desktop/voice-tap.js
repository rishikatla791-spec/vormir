/* Passes the microphone's sound on to voice.js, about 25 times a second. */
"use strict";

const BLOCK = 640;

class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.block = new Float32Array(BLOCK); this.at = 0; }
  process([input]) {
    const sound = input && input[0];
    if (!sound) return true;
    for (let i = 0; i < sound.length;) {
      const n = Math.min(sound.length - i, BLOCK - this.at);
      this.block.set(sound.subarray(i, i + n), this.at);
      this.at += n;
      i += n;
      if (this.at === BLOCK) { this.port.postMessage(this.block, [this.block.buffer]); this.block = new Float32Array(BLOCK); this.at = 0; }
    }
    return true;
  }
}
registerProcessor("vormir-tap", Tap);
