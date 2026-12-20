/* Speech to text on this PC, with whisper.cpp: what is said never leaves it.

   The files (desk-voice-files.json) are downloaded once, when the user asks for voice, and are only used when their
   SHA-256 is the one published. The engine is a small server on 127.0.0.1, under a path only this launch knows, so no
   web page can use it. It starts when the user begins to speak (half a second) and ends when it hasn't been used for
   a while: with no voice, nothing runs. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const net = require("node:net");
const http = require("node:http");
const crypto = require("node:crypto");
const { spawn, execFile } = require("node:child_process");
const FILES = require("./desk-voice-files.json");

const TAR = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
const START_MS = 15000;
const HEAR_MS = 60000;
const IDLE_MS = 5 * 60000;
const POLL_MS = 40;
const RATE = 16000;
// How much sound the model looks at: 50 a second. Ten seconds is three times faster than its full thirty, and
// anything shorter makes it repeat itself.
const SHORT = { seconds: 9, window: 512 }, LONG_WINDOW = 0;
// What whisper writes for noise: [BLANK_AUDIO], (music), *coughs*.
const NOISE = /\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|\u266a[^\u266a]*\u266a?/g;

const threads = () => Math.max(2, Math.min(8, Math.floor(os.cpus().length / 2)));
const sha256 = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash("sha256");
  fs.createReadStream(file).on("data", (d) => h.update(d)).on("error", reject).on("end", () => resolve(h.digest("hex")));
});
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().on("error", reject);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

/** 16-bit mono samples as a .wav file. */
function wav(samples, rate = RATE) {
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength), head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** Post a form to the engine, each time on a connection of its own (it closes kept ones without a word). */
async function post(url, form, signal) {
  const sent = new Response(form), body = Buffer.from(await sent.arrayBuffer());
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: "POST", agent: false, signal, headers: { "Content-Type": sent.headers.get("content-type"), "Content-Length": body.length } }, (res) => {
      let said = "";
      res.setEncoding("utf8");
      res.on("data", (t) => { said += t; }).on("error", reject).on("end", () => resolve({ status: res.statusCode, said }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

/** The words, without what stands for noise. */
const words = (said) => String(said || "").replace(NOISE, " ").replace(/\s+/g, " ").trim();

class Speech {
  /** dir(): where the files are kept. files, fetch and idleMs are for tests. */
  constructor({ dir, files = FILES, fetch: get = fetch, idleMs = IDLE_MS }) {
    Object.assign(this, { dir, files, get, idleMs, proc: null, model: null, ready: null, address: "", idle: null, busy: 0, installing: null, checked: new Map(), run: null });
  }

  _model(name) { return path.join(this.dir(), "models", path.basename(new URL(this.files.models[name].url).pathname)); }
  _server() { return path.join(this.dir(), "engine", ...this.files.engine.server.split("/")); }
  _has(file, size) { try { const s = fs.statSync(file); return s.isFile() && (size === undefined || s.size === size); } catch (err) { return false; } }

  /** Which models are here, and whether the engine is: { engine, models: [{ name, label, about, size, installed }] }. */
  state() {
    return { engine: this._has(this._server()), models: Object.entries(this.files.models).map(([name, m]) => ({ name, label: m.label, about: m.about, size: m.size, installed: this._has(this._model(name), m.size) })),
      engineSize: this.files.engine.size, installing: this.installing && { ...this.installing.progress } };
  }
  has(name) { return Object.hasOwn(this.files.models, name) && this._has(this._server()) && this._has(this._model(name), this.files.models[name].size); }

  /** Download what this model needs. onProgress({ model, done, total }) as it comes. One at a time. */
  install(name, onProgress = () => {}) {
    if (!Object.hasOwn(this.files.models, name)) return Promise.reject(new Error("There is no such voice model."));
    if (this.installing) return Promise.reject(new Error("A download is already under way."));
    const stop = new AbortController(), m = this.files.models[name], e = this.files.engine;
    const parts = [...(this._has(this._server()) ? [] : [e]), ...(this._has(this._model(name), m.size) ? [] : [m])];
    const progress = { model: name, done: 0, total: parts.reduce((n, p) => n + p.size, 0) };
    this.installing = { stop, progress };
    const more = (n) => { progress.done += n; onProgress({ ...progress }); };
    return (async () => {
      if (parts.includes(e)) await this._engine(e, more, stop.signal);
      if (parts.includes(m)) await this._download(m, this._model(name), more, stop.signal);
    })().catch((err) => { throw new Error(stop.signal.aborted ? "The download was stopped." : `The voice files couldn't be downloaded: ${err.message}`); })
      .finally(() => { this.installing = null; });
  }
  cancelInstall() { if (this.installing) this.installing.stop.abort(); }

  async _download({ url, size, sha256: want }, to, more, signal) {
    await fs.promises.mkdir(path.dirname(to), { recursive: true });
    const part = `${to}.${crypto.randomBytes(4).toString("hex")}.part`;
    try {
      const res = await this.get(url, { signal });
      if (!res.ok || !res.body) throw new Error(`${new URL(url).host} answered ${res.status}.`);
      const out = await fs.promises.open(part, "wx"), h = crypto.createHash("sha256");
      let got = 0;
      try {
        for await (const chunk of res.body) {
          got += chunk.length;
          if (got > size) throw new Error("the file is larger than it should be.");
          h.update(chunk);
          await out.write(chunk);
          more(chunk.length);
        }
      } finally { await out.close(); }
      if (got !== size || h.digest("hex") !== want) throw new Error("the file isn't the one that was published, so it was thrown away.");
      await fs.promises.rename(part, to);
    } finally { await fs.promises.rm(part, { force: true }); }
  }

  async _engine(e, more, signal) {
    const zip = path.join(this.dir(), "engine.zip"), to = path.join(this.dir(), "engine");
    await this._download(e, zip, more, signal);
    await fs.promises.rm(to, { recursive: true, force: true });
    await fs.promises.mkdir(to, { recursive: true });
    await new Promise((resolve, reject) => {
      execFile(TAR, ["-xf", zip, "-C", to, ...Object.keys(e.files)], { windowsHide: true, signal }, (err) => (err ? reject(new Error("the engine couldn't be unpacked.")) : resolve()));
    });
    await fs.promises.rm(zip, { force: true });
  }

  /** Delete a model; the engine too, once none is left. */
  async remove(name) {
    if (!Object.hasOwn(this.files.models, name)) throw new Error("There is no such voice model.");
    this.stop();
    await fs.promises.rm(this._model(name), { force: true, maxRetries: 5, retryDelay: 200 });
    if (!this.state().models.some((m) => m.installed)) await fs.promises.rm(path.join(this.dir(), "engine"), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  /** Start the engine with this model, if it isn't running. */
  warm(name) {
    this._used();
    if (this.ready && this.model === name) return this.ready;
    this.stop();
    if (!this.has(name)) return Promise.reject(new Error("The voice files aren't on this PC yet. Get them in Vormir's Voice settings."));
    this.model = name;
    const run = this.run = {}, ready = this._start(name, run);
    this.ready = ready;
    // A failed start must not stick: the next one tries again.
    ready.catch(() => { if (this.ready === ready) this.stop(); });
    this._used();
    return ready;
  }

  async _start(name, run) {
    // A file changed since it was downloaded is never run: looked at once for each state of the file.
    const at = (file) => path.join(this.dir(), "engine", ...file.split("/"));
    const want = [[this._model(name), this.files.models[name].sha256], ...Object.entries(this.files.engine.files || {}).map(([f, hash]) => [at(f), hash])];
    await Promise.all(want.map(async ([file, hash]) => {
      const s = await fs.promises.stat(file).catch(() => null), state = s && `${s.size}|${s.mtimeMs}`;
      if (s && this.checked.get(file) === state) return;
      if (!s || await sha256(file) !== hash) throw new Error("The voice files on this PC are damaged. Remove them in Vormir's Voice settings and get them again.");
      this.checked.set(file, state);
    }));
    const port = await freePort(), secret = crypto.randomBytes(16).toString("hex");
    // Stopped, or begun anew, while the files were looked at: only the latest start makes an engine.
    if (this.run !== run) throw new Error("Voice was stopped.");
    const proc = spawn(this._server(), ["-m", this._model(name), "--host", "127.0.0.1", "--port", String(port), "--request-path", `/${secret}`, "-t", String(threads()), "-sns", "-nt"],
      { windowsHide: true, stdio: ["ignore", "ignore", "pipe"], cwd: path.dirname(this._server()) });
    this.proc = proc;
    let ended = null, said = "";
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (t) => { said = (said + t).slice(-600); });
    proc.on("error", (err) => { ended = err.message; });
    proc.on("exit", (code) => {
      ended = ended || `it ended (${code}) ${said.trim().split("\n").pop() || ""}`.trim();
      if (this.proc === proc) { this.proc = null; this.ready = null; this.model = null; }
    });
    for (const until = Date.now() + START_MS; ;) {
      if (ended) throw new Error(`The voice engine didn't start: ${ended}`);
      const open = await new Promise((resolve) => { const s = net.connect(port, "127.0.0.1", () => { s.destroy(); resolve(true); }).on("error", () => resolve(false)); });
      if (open) break;
      if (Date.now() > until) throw new Error("The voice engine didn't start in time.");
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    this.address = `http://127.0.0.1:${port}/${secret}/inference`;
  }

  /** What is said in these samples (Int16Array, 16 kHz mono). prompt: words it should expect. */
  async hear(samples, how = {}) {
    this.busy += 1;
    try { return await this._hear(samples, how); } finally { this.busy -= 1; this._used(); }
  }
  async _hear(samples, { model, language = "en", prompt = "", signal }) {
    await this.warm(model);
    const form = new FormData(), seconds = samples.length / RATE;
    form.append("file", new Blob([wav(samples)], { type: "audio/wav" }), "said.wav");
    for (const [k, v] of Object.entries({ response_format: "json", temperature: "0", language, prompt, audio_ctx: String(seconds <= SHORT.seconds ? SHORT.window : LONG_WINDOW) })) form.append(k, v);
    const limit = AbortSignal.timeout(HEAR_MS);
    const { status, said } = await post(this.address, form, signal ? AbortSignal.any([signal, limit]) : limit);
    let body = {};
    try { body = JSON.parse(said); } catch (err) { /* said below */ }
    if (status !== 200 || typeof body.text !== "string") throw new Error(`The voice engine answered ${status}${body.error ? `: ${body.error}` : ""}.`);
    return words(body.text);
  }

  // It ends when it hasn't been used for a while, but never while it is hearing something.
  _used() { clearTimeout(this.idle); this.idle = setTimeout(() => (this.busy ? this._used() : this.stop()), this.idleMs); if (this.idle.unref) this.idle.unref(); }
  stop() {
    clearTimeout(this.idle);
    const { proc } = this;
    this.run = null;
    this.proc = null;
    this.ready = null;
    this.model = null;
    this.address = "";
    if (proc) try { proc.kill(); } catch (err) { /* already gone */ }
  }
}

module.exports = { Speech, wav, words, RATE };
