/* The real voice window in Electron, hearing a recording. With VORMIR_VOICE_DIR, the real engine reads it. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { wav, RATE } = require("../desk-speech");

let electron = null;
try { electron = require("electron"); } catch (err) { /* not installed here, as in CI: skipped */ }
const ready = typeof electron === "string", { VORMIR_VOICE_DIR: dir, VORMIR_VOICE_WAV: said } = process.env;

async function listen(t, speech, env = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "vx-vw-")), file = path.join(home, "mic.wav");
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const quiet = (s) => Int16Array.from({ length: s * RATE }, (_, i) => Math.sin(i * i) * 12), all = [quiet(1), speech, quiet(4)];
  const sound = new Int16Array(all.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of all) { sound.set(a, at); at += a.length; }
  fs.writeFileSync(file, wav(sound));
  const { ELECTRON_RUN_AS_NODE: _, ...rest } = process.env;
  const out = await new Promise((ok) => execFile(electron, [path.join(__dirname, "voice.page.js"), `--user-data-dir=${path.join(home, "data")}`], { env: { ...rest, VX_WAV: file, ...env }, timeout: 60000, windowsHide: true, maxBuffer: 4e6 }, (err, o, e) => ok(`${o}\n${err ? `${err.message}\n${e}` : ""}`)));
  const line = out.split("\n").find((l) => l.startsWith("RESULT "));
  assert.ok(line, out.slice(0, 1500));
  return JSON.parse(line.slice(7));
}

test("the voice window opens the microphone, hears speech end, and speaks", { skip: !ready }, async (t) => {
  // Not words, but loud and soft like them.
  const r = await listen(t, Int16Array.from({ length: RATE }, (_, i) => Math.sin(i * 0.09) * 9000 * (0.6 + 0.4 * Math.sin(i / 1600))), { VORMIR_VOICE_DIR: "" });
  assert.deepEqual([r.said, r.notes, r.clip.spoke], [["Mute."], [], true], JSON.stringify(r));
  assert.deepEqual(r.phases, ["opening", "listening", "hearing", "off"]);
  assert.ok(r.clip.seconds > 0.9 && r.clip.seconds < 2.2, String(r.clip.seconds));
  assert.ok(r.levels > 0.2);
  if (process.platform === "win32") assert.equal(r.spoken, "ended");
});

test("nobody speaks: it says so", { skip: !ready }, async (t) => {
  const r = await listen(t, new Int16Array(RATE), { VORMIR_VOICE_DIR: "" });
  assert.deepEqual([r.said, r.clip.spoke], [[], false]);
  assert.match(r.notes[0], /didn't hear/);
});

test("a spoken request, through the real microphone path and the real engine, is understood", { skip: !ready || !dir || !said }, async (t) => {
  const pcm = fs.readFileSync(said).subarray(44);
  const r = await listen(t, new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + (pcm.length & ~1))));
  console.log(`heard "${r.said[0]}", ready ${r.ms} ms after the end`);
  assert.deepEqual(r.steps, [{ do: "volume", value: "30" }], JSON.stringify(r));
});
