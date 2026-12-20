/* The speech engine's files and the ear. The real engine is used when VORMIR_VOICE_DIR says where it is. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { Speech, wav, words } = require("../desk-speech");
const { Ear, samples, RATE } = require("../desk-ear");

const temp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "vx-voice-")); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })); return d; };
const tone = (seconds, loud, freq = 220) => Float32Array.from({ length: seconds * RATE }, (_, i) => Math.sin((2 * Math.PI * freq * i) / RATE) * loud);

test("the list of files is whole: https, pinned, with a size and a checksum", () => {
  const { engine, models, defaultModel } = require("../desk-voice-files.json");
  assert.ok(models[defaultModel]);
  assert.ok(engine.files[engine.server]);
  for (const hash of Object.values(engine.files)) assert.match(hash, /^[0-9a-f]{64}$/);
  for (const f of [engine, ...Object.values(models)]) {
    assert.match(f.url, /^https:\/\/(?:github\.com|huggingface\.co)\//);
    assert.match(f.sha256, /^[0-9a-f]{64}$/);
    assert.ok(f.size > 1e6);
    assert.doesNotMatch(f.url, /\/(?:main|master|latest)\//);
  }
});

test("a download is kept only when it is the published file", async (t) => {
  const good = Buffer.from("the model"), hash = crypto.createHash("sha256").update(good).digest("hex"), dir = temp(t);
  const files = { engine: { server: "Release/s.exe", size: 1 }, models: { m: { label: "M", about: "", url: "https://x.test/a/m.bin", size: good.length, sha256: hash } } };
  fs.mkdirSync(path.join(dir, "engine", "Release"), { recursive: true });
  fs.writeFileSync(path.join(dir, "engine", "Release", "s.exe"), "x");
  const serve = (body, status = 200) => async () => new Response(body, { status });
  const left = () => (fs.existsSync(path.join(dir, "models")) ? fs.readdirSync(path.join(dir, "models")) : []);
  for (const [bad, why] of [[Buffer.from("the modeL"), /isn't the one/], [Buffer.from("the model and more"), /larger/], [Buffer.from("the"), /isn't the one/]]) {
    await assert.rejects(new Speech({ dir: () => dir, files, fetch: serve(bad) }).install("m"), why);
    assert.deepEqual(left(), []);
  }
  await assert.rejects(new Speech({ dir: () => dir, files, fetch: serve("no", 404) }).install("m"), /answered 404/);
  const s = new Speech({ dir: () => dir, files, fetch: serve(good) }), seen = [];
  assert.equal(s.has("m"), false);
  await s.install("m", (p) => seen.push(p.done));
  assert.deepEqual([s.has("m"), left(), seen.at(-1), s.installing], [true, ["m.bin"], good.length, null]);
  await assert.rejects(s.install("__proto__"), /no such/);
  // Changed afterwards: it isn't run.
  fs.writeFileSync(path.join(dir, "models", "m.bin"), "the modeL");
  await assert.rejects(s.warm("m"), /damaged/);
  await s.remove("m");
  assert.deepEqual([s.has("m"), s.state().engine], [false, false]);
});

test("noise isn't words", () => {
  assert.equal(words(" [BLANK_AUDIO]\n"), "");
  assert.equal(words("(wind blowing) Mute. *cough*"), "Mute.");
  assert.equal(wav(new Int16Array(4)).length, 52);
});

test("the ear: silence, a click and a steady fan aren't speech; speech is, and is cut out", () => {
  const ear = (...parts) => { const e = new Ear(); for (const p of parts) for (let i = 0; i < p.length; i += 777) e.push(p.subarray(i, i + 777)); return e; };
  const quiet = tone(1, 0.0004), noise = Float32Array.from({ length: RATE * 3 }, (_, i) => Math.sin(i * i) * 0.004);
  assert.equal(ear(quiet, quiet).spoke, false);
  assert.equal(ear(quiet, tone(0.04, 0.5), quiet).spoke, false);
  assert.equal(ear(noise).spoke, false);
  const e = ear(quiet, tone(0.5, 0.2), quiet);
  assert.equal(e.spoke, true);
  assert.ok(Math.abs(e.voicedMs - 500) <= 60, String(e.voicedMs));
  assert.ok(Math.abs(e.quietMs - 1000) <= 60, String(e.quietMs));
  const cut = samples([quiet, tone(0.5, 0.2), quiet], e.span);
  assert.ok(Math.abs(cut.length / RATE - 0.98) < 0.1, String(cut.length / RATE));
  assert.ok(ear(noise, tone(0.5, 0.15), noise).spoke);
});

test("stopped and begun again while it starts: there is only ever one engine", async () => {
  const s = new Speech({ dir: () => "x", files: { engine: { server: "s.exe" }, models: { m: {} } } }), runs = [];
  s.has = () => true;
  s._start = async (name, run) => { runs.push(run); await new Promise((r) => setTimeout(r, 5)); if (s.run !== run) throw new Error("Voice was stopped."); return "made"; };
  const first = s.warm("m"); s.stop(); const second = s.warm("m");
  await assert.rejects(first, /stopped/);
  assert.equal(await second, "made");
  assert.equal(runs.length, 2);
  s.stop();
});

const dir = process.env.VORMIR_VOICE_DIR, said = process.env.VORMIR_VOICE_WAV;
test("the real engine hears a spoken request, and no web page can use it", { skip: !dir || !said }, async (t) => {
  const s = new Speech({ dir: () => dir, idleMs: 1500 });
  t.after(() => s.stop());
  const pcm = fs.readFileSync(said).subarray(44), clip = new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + (pcm.length & ~1)));
  const start = performance.now();
  assert.match(await s.hear(clip, { model: "small" }), /set volume to 30/i);
  console.log(`first ${Math.round(performance.now() - start)} ms`);
  const again = performance.now();
  await s.hear(clip, { model: "small" });
  console.log(`then ${Math.round(performance.now() - again)} ms`);
  const { origin } = new URL(s.address), knock = await fetch(`${origin}/inference`, { method: "POST", headers: { connection: "close" } }).then((x) => x.status, () => 0);
  assert.notEqual(knock, 200);
  await new Promise((r) => setTimeout(r, 1900));
  assert.equal(s.proc, null, "it ends when it isn't used");
});
