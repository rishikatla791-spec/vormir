/* Vormir's own Windows: a second session of the user's account, in a window of its own (desk-second-window.cs).

   What Helios does there uses that session's mouse, keyboard, front window and clipboard, so the user goes on working
   in theirs and the two never meet. The window can be watched or put away at any time; the work goes on.

     off -- start() -- opening -- (the user signs in) -- starting -- ready -- end() -- off

   A worker in that session (desk-second-worker.ps1) starts the same helpers there that work in the user's session
   (spawn), over a named pipe with a name only this launch knows. Windows has to allow child sessions first: once, as
   administrator, after the user presses Yes (allow). */
"use strict";

const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const SCRIPT = path.join(__dirname, "desk-second-window.ps1");
const GB = 1024 ** 3;
const NEEDS_FREE = 2.5 * GB;             // a second desktop and an app in it; with less, the whole PC gets slow
const SIGN_IN_MS = 5 * 60000;
const WORKER_MS = 60000;                 // a fresh session's desktop takes a while
const TRY_MS = 1000;
const OPEN_MS = 30000;
const GREET_MS = 10000;

const shell = (args) => spawn("powershell.exe", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", SCRIPT, ...args], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });

// What runs as administrator, after the user's Yes: in the command itself, so no other program can change it first.
// It never lets another computer in.
const ALLOW = `if ((Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server').fDenyTSConnections -ne 1) { exit 2 }
Start-Service TermService
Add-Type -Namespace V -Name W -MemberDefinition '[DllImport("wtsapi32.dll")] public static extern bool WTSEnableChildSessions(bool on);'
if (-not [V.W]::WTSEnableChildSessions($true)) { exit 3 }`;

/** Run one action of the script; answers its one line of JSON. */
function ask(...args) {
  return new Promise((resolve, reject) => {
    const proc = shell(["-Do", ...args]);
    let said = "";
    proc.stdout.setEncoding("utf8").on("data", (t) => { said += t; });
    proc.on("error", reject);
    proc.on("close", () => {
      let o = null;
      try { o = JSON.parse(said.trim().split("\n").pop()); } catch (err) { /* said below */ }
      if (!o) reject(new Error("Windows didn't answer about the second session."));
      else if (o.error) reject(new Error(o.error));
      else resolve(o);
    });
  });
}

/** A program in the second session, as child_process has them. */
class FarProcess extends EventEmitter {
  constructor(kill) {
    super();
    Object.assign(this, { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, killed: false, _kill: kill });
  }
  kill() { this.killed = true; this._kill(); return true; }
  _join(io) { this.io = io; this.stdin.pipe(io); io.pipe(this.stdout); io.on("error", () => {}); }
  _end(code, why = "") {
    if (this.exitCode !== null) return;
    this.exitCode = code;
    if (why) this.stderr.write(`${why}\n`);
    this.stderr.end();
    const over = () => { this.emit("exit", code, null); this.emit("close", code, null); };
    // What it said last may still be on its way.
    if (!this.io || this.stdout.writableFinished) { this.stdout.end(); over(); return; }
    if (this.io.readableEnded || this.io.destroyed) { this.stdout.end(); over(); return; }
    this.io.once("close", over);
  }
}

class SecondDesktop extends EventEmitter {
  /** free(): bytes of free memory; run and tell start the window and ask the script (pretended in tests). */
  constructor({ free = () => os.freemem(), run = shell, tell = ask, needs = NEEDS_FREE } = {}) {
    super();
    Object.assign(this, { free, run, tell, needs, phase: "off", shown: false, session: 0, window: null, pipe: "", server: null, control: null, starting: null, closing: null, opened: null, secret: "", far: new Map(), opens: new Map(), next: 1, why: "" });
  }

  state() { return { phase: this.phase, shown: this.shown, why: this.why }; }
  _to(phase, why = "") { this.phase = phase; this.why = why; this.emit("state", this.state()); }

  /** Does Windows allow it yet? */
  async allowed() { return (await this.tell("check")).allowed === true; }
  /** Ask Windows to: it shows its own box, and the user presses Yes. */
  async allow() {
    await new Promise((resolve) => {
      const line = `Start-Process powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${Buffer.from(ALLOW, "utf16le").toString("base64")}'`;
      spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", line], { windowsHide: true, stdio: "ignore" }).on("close", resolve).on("error", resolve);
    });
    if (!(await this.allowed())) throw new Error("Windows wasn't allowed to open a second session, so nothing was changed.");
  }

  /** Open it, and wait until Helios can work there. The user signs in, in its window. */
  start() {
    if (this.starting) return this.starting;
    if (this.phase === "ready" && !this.closing) return Promise.resolve();
    const free = this.free(), gb = (n) => (n / GB).toFixed(1);
    if (free < this.needs) return Promise.reject(new Error(`Vormir's own Windows needs about ${gb(this.needs)} GB of free memory, and ${gb(free)} GB is free. Close something, or sign out another account on this PC.`));
    const run = this.opened = {}, mine = this.starting = Promise.resolve(this.closing).then(() => this._start(run))
      .catch(async (err) => { await this._close(err.message); throw err; })
      .finally(() => { if (this.starting === mine) this.starting = null; });
    return mine;
  }
  async _start(run) {
    const still = () => { if (this.opened !== run) throw new Error("Vormir's own Windows was closed while it opened."); };
    still();
    this._to("opening");
    const allowed = await this.allowed();
    still();
    if (!allowed) throw Object.assign(new Error("Windows doesn't allow a second session yet."), { notAllowed: true });
    const joined = new Promise((resolve, reject) => { this._joined = resolve; this._lost = reject; });
    joined.catch(() => {});
    await this._listen();
    still();
    await this._open();
    still();
    this._to("starting");
    let why = null;
    // Its Explorer may not be up yet: ask until the worker has come.
    for (const until = Date.now() + WORKER_MS; Date.now() < until && !this.control && this.window;) {
      try {
        await this.tell("start", "-Pipe", this.pipe, "-Secret", this.secret);
        why = null;
        await Promise.race([joined, new Promise((r) => { setTimeout(r, WORKER_MS / 4).unref(); })]);
      } catch (err) { why = err; await new Promise((r) => setTimeout(r, TRY_MS)); }
    }
    still();
    if (!this.control) throw new Error(`Vormir's own Windows opened, but nothing could be started in it${why ? `: ${why.message}` : "."}`);
    this._to("ready");
  }

  /** Other accounts on this PC can see a pipe's name and come to it. So nothing is said to whoever comes before they
      give the secret, as their first line; only the worker was told it. then(io): it did. */
  _greet(io, then) {
    const want = Buffer.from(`${this.secret}\n`);
    let got = Buffer.alloc(0);
    const timer = setTimeout(() => io.destroy(), GREET_MS);
    io.on("error", () => {}).once("close", () => clearTimeout(timer));
    const hear = (chunk) => {
      got = Buffer.concat([got, chunk]);
      if (got.length < want.length) return;
      io.removeListener("data", hear);
      io.pause();
      clearTimeout(timer);
      if (!crypto.timingSafeEqual(got.subarray(0, want.length), want)) { io.destroy(); return; }
      if (got.length > want.length) io.unshift(got.subarray(want.length));
      then(io);
    };
    io.on("data", hear);
  }

  // The pipe the worker comes to.
  _listen() {
    this.pipe = `vormir-${crypto.randomBytes(16).toString("hex")}`;
    this.secret = crypto.randomBytes(24).toString("hex");
    return new Promise((resolve, reject) => {
      this.server = net.createServer((coming) => this._greet(coming, (io) => {
        if (this.control) { io.destroy(); return; }
        this.control = io;
        let said = "";
        io.setEncoding("utf8").on("data", (t) => {
          said += t;
          for (let nl; (nl = said.indexOf("\n")) >= 0; said = said.slice(nl + 1)) this._heard(said.slice(0, nl));
        });
        io.on("close", () => {
          if (this.control !== io) return;
          this.control = null;
          if (this.phase === "ready") this._close("Vormir's own Windows was closed.");
        });
        io.resume();
      })).on("error", reject).listen(`\\\\.\\pipe\\${this.pipe}`, resolve);
    });
  }
  _heard(line) {
    let m;
    try { m = JSON.parse(line); } catch (err) { return; }
    if (m.hello !== undefined) { this.session = m.hello; if (this._joined) this._joined(); return; }
    if (m.opened !== undefined) { const f = this.opens.get(m.opened); this.opens.delete(m.opened); if (f) f(m.why); return; }
    const p = m.exit !== undefined && this.far.get(m.exit);
    if (p) { this.far.delete(m.exit); p._end(m.code, m.why); }
  }

  _open() {
    return new Promise((resolve, reject) => {
      const proc = this.window = this.run(["-Do", "window"]);
      const timer = setTimeout(() => reject(new Error("Nobody signed in to Vormir's own Windows, so it was closed.")), SIGN_IN_MS);
      const done = (f, v) => { clearTimeout(timer); f(v); };
      let said = "";
      proc.stdin.on("error", () => {});
      proc.stdout.setEncoding("utf8").on("data", (t) => {
        said += t;
        for (let nl; (nl = said.indexOf("\n")) >= 0; said = said.slice(nl + 1)) {
          let m = {};
          try { m = JSON.parse(said.slice(0, nl)); } catch (err) { continue; }
          if (m.event === "signed_in") done(resolve);
          else if (m.event === "control") this.emit("control", m.code === 1);
          else if (["connected", "shown", "hidden"].includes(m.event)) { this.shown = m.event !== "hidden"; this.emit("state", this.state()); }
          else if (["disconnected", "failed"].includes(m.event) || m.error) done(reject, new Error(m.error || `Windows closed the second session (${m.code}).`));
        }
      });
      proc.on("error", (err) => done(reject, err));
      proc.on("close", () => {
        done(reject, new Error("The window of Vormir's own Windows was closed."));
        if (this.window !== proc) return;
        this.window = null;
        if (this.phase === "ready") this._close("Vormir's own Windows was closed.");
      });
    });
  }

  _say(what) { if (this.window) this.window.stdin.write(`${what}\n`); }
  watch() { this._say("watch"); }
  hide() { this._say("hide"); }

  /** Start a program there. Like child_process.spawn, as far as the helpers use it. */
  spawn(file, args = [], { env, cwd } = {}) {
    const id = this.next++, send = (o) => { if (this.control) this.control.write(`${JSON.stringify(o)}\n`); };
    const far = new FarProcess(() => send({ kill: id }));
    if (!this.control) { setImmediate(() => far.emit("error", new Error("Vormir's own Windows isn't open."))); return far; }
    this.far.set(id, far);
    const door = net.createServer((coming) => this._greet(coming, (io) => { if (far.io) { io.destroy(); return; } door.close(); far._join(io); }));
    door.on("error", (err) => { this.far.delete(id); far.emit("error", err); });
    far.once("exit", () => door.close());
    // Only what differs from Vormir's own surroundings: the rest is that session's.
    const own = env && Object.fromEntries(Object.entries(env).filter(([k, v]) => v !== undefined && process.env[k] !== v));
    door.listen(`\\\\.\\pipe\\${this.pipe}-${id}`, () => send({ start: id, file, args: args.map(String), cwd, env: own }));
    return far;
  }

  /** Open a file, an address or a program there, as a double-click would. */
  open(file, args = []) {
    if (!this.control) return Promise.reject(new Error("Vormir's own Windows isn't open."));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.opens.delete(id); reject(new Error("Vormir's own Windows didn't answer.")); }, OPEN_MS);
      this.opens.set(id, (why) => { clearTimeout(timer); if (why) reject(new Error(why)); else resolve(); });
      this.control.write(`${JSON.stringify({ open: id, file: String(file), args: args.map(String) })}\n`);
    });
  }

  /** Vormir is quitting. The window signs out by itself when nobody talks to it any more, after a crash too. */
  leave() { if (this.window) this.window.stdin.end(); }

  /** Close it, with everything in it. What isn't saved there is lost, so it is only done when the work is over. */
  end() { return this._close(); }
  _close(why = "") {
    const before = this.closing || Promise.resolve(), mine = this.closing = before.then(() => this._closeNow(why)).finally(() => { if (this.closing === mine) this.closing = null; });
    this.opened = null;               // whatever is still opening is for nothing
    return mine;
  }
  async _closeNow(why) {
    const { window, control, server, session } = this, text = why || "Vormir's own Windows was closed.";
    if (this.phase === "ready") this._to("closing");
    Object.assign(this, { window: null, control: null, server: null, session: 0, shown: false });
    if (this._lost) this._lost(new Error(text));
    const far = [...this.far.values()];
    this.far.clear();
    for (const f of this.opens.values()) f(text);
    this.opens.clear();
    if (control) control.destroy();
    if (server) server.close();
    for (const p of far) { if (p.io) p.io.destroy(); p._end(-1, text); }
    // Signed out, not only disconnected: otherwise its programs would stay in memory.
    if (window) try { window.stdin.write("end\n"); } catch (err) { /* already gone */ }
    if (session || window) await this.tell("end").catch(() => {});
    if (this.phase !== "off" || why) this._to("off", why);
  }
}

module.exports = { SecondDesktop, FarProcess, NEEDS_FREE };
