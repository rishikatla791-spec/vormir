/* Finding files by pattern and text inside them, for files_run (file-run.js).

   search(files, job) runs in a thread of its own: a folder with a hundred thousand files, or a pattern that never comes to
   an end, holds up nothing else in Vormir, and is cut off when its time is over. What was found until then is given back,
   and it says that it isn't all.

   job: { root, find: "src/**\/*.js" }  or  { root, files, text | regex, ignoreCase, wholeWord, context, limit }
   Never looked into: keys, sign-ins and private app data (desk-files.js), and folders that hold other people's code. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const { Files, SKIP_DIRS } = require("./desk-files");

const SEARCH_MS = 20000;
const MAX_TEXT_FILE = 5 * 1024 * 1024;
const LOOK_FOR_ZERO = 8192;            // a file with a zero byte this early isn't text
const TELL_EVERY = 200;
const LONG_LINE = 300;
const LIMIT = { usual: 100, most: 1000 };
const MOST_CONTEXT = 5;

const slashes = (p) => p.replace(/\\/g, "/");
const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What to look for, as a RegExp with the g flag. A whole word ends where no letter, digit, _ or $ goes on. */
function patternOf({ text, regex, ignoreCase = false, wholeWord = false }) {
  const source = regex !== undefined ? String(regex) : literal(String(text));
  if (!source) throw new Error("Give the text to look for.");
  const flags = `g${ignoreCase ? "i" : ""}${regex !== undefined ? "m" : ""}`;
  // A text that itself begins or ends with another sign (".card") has its edge there already.
  const before = regex !== undefined || /^[\w$]/.test(text) ? "(?<![\\w$])" : "", after = regex !== undefined || /[\w$]$/.test(text) ? "(?![\\w$])" : "";
  try { return new RegExp(wholeWord ? `${before}(?:${source})${after}` : source, flags); } catch (err) { throw new Error(`That isn't a valid regex: ${err.message}`); }
}

// Node's globs leave out names that begin with a dot (.github), which belong to a project like any other.
const dotted = (p) => p.replace(/(^|\/)\./g, "$1\u0001");

/** Does this path from the folder fit? "*.js" fits at any depth, "src/*.js" only there; several with commas outside braces. */
function globOf(pattern) {
  const all = String(pattern || "**/*").split(/,(?![^{]*\})/).map((s) => slashes(s.trim()).replace(/^\.\//, "").toLowerCase()).filter(Boolean)
    .map((s) => (s.endsWith("/") ? `${s}**/*` : s)).map((s) => (s.includes("/") ? s : `**/${s}`));
  if (all.some((s) => s.startsWith("/") || /^[a-z]:/.test(s) || s.split("/").includes(".."))) throw new Error("Give a pattern from the folder on, like src/**/*.js.");
  const globs = all.map((s) => [s, dotted(s)]);
  return (rel) => { const low = rel.toLowerCase(), plain = dotted(low); return globs.some(([s, glob]) => s === "**/*" || s === low || path.posix.matchesGlob(plain, glob)); };
}

/** The text of a file, or null when it isn't text. */
function textOf(bytes) {
  if (bytes.length > 1 && bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.toString("utf16le").replace(/^\ufeff/, "");
  return bytes.subarray(0, LOOK_FOR_ZERO).includes(0) ? null : bytes.toString("utf8").replace(/^\ufeff/, "");
}

const brief = (line) => (line.length > LONG_LINE ? `${line.slice(0, LONG_LINE)}\u2026` : line);

/** The lines that fit, with those around them: [{ line, text, hit }], and how often it was found. */
function linesOf(text, look, context, room) {
  const lines = text.split(/\r?\n/), starts = [0], hits = new Set();
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) starts.push(at + 1);
  let count = 0, line = 0;
  for (const m of text.matchAll(look)) {
    if (!m[0]) continue;
    count += 1;
    while (line + 1 < starts.length && starts[line + 1] <= m.index) line += 1;
    hits.add(line);
  }
  const shown = new Set([...hits].slice(0, room).flatMap((n) => Array.from({ length: 2 * context + 1 }, (_, i) => n - context + i)).filter((n) => n >= 0 && n < lines.length));
  return { count, found: hits.size, lines: [...shown].sort((a, b) => a - b).map((n) => ({ line: n + 1, text: brief(lines[n]), hit: hits.has(n) })) };
}

/** Every file under root that fits, folder by folder, in the order of their names. */
function* walk(files, root, fits, skipped) {
  const queue = [root];
  while (queue.length) {
    const dir = queue.shift();
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { skipped.closed += 1; continue; }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of entries) {
      const p = path.win32.join(dir, e.name);
      if (files._secret(p)) { skipped.secret += 1; continue; }
      // Not through links and junctions: they lead elsewhere, or round in a circle.
      if (e.isDirectory()) { if (SKIP_DIRS.has(e.name.toLowerCase())) skipped.folders.add(e.name); else queue.push(p); } else if (e.isFile()) { const rel = slashes(path.win32.relative(root, p)); if (fits(rel)) yield { p, rel }; }
    }
  }
}

function work({ rules, job }) {
  const files = new Files(rules), skipped = { closed: 0, secret: 0, folders: new Set(), big: 0 }, fits = globOf(job.find || job.files);
  const limit = Math.max(1, Math.min(Number(job.limit) || LIMIT.usual, LIMIT.most)), changed = new Map(job.changed || []);
  const look = job.find === undefined ? patternOf(job) : null, context = Math.max(0, Math.min(Number(job.context) || 0, MOST_CONTEXT));
  const out = { files: [], total: 0, matches: 0, seen: 0 };
  const tell = (over) => parentPort.postMessage({ ...out, skipped: { ...skipped, folders: [...skipped.folders] }, over });
  let room = limit, shown = 0;
  const one = ({ p, rel }) => {
    out.seen += 1;
    if (!look) {
      out.total += 1;
      if (out.files.length < limit) { const st = fs.statSync(p, { throwIfNoEntry: false }); if (st) out.files.push({ path: rel, size: st.size }); }
      return;
    }
    let text = changed.get(p.toLowerCase());
    if (text === undefined) {
      try { if (fs.statSync(p).size > MAX_TEXT_FILE) { skipped.big += 1; return; } text = textOf(fs.readFileSync(p)); } catch (err) { skipped.closed += 1; return; }
    }
    if (text === null) return;
    const r = linesOf(text, look, context, room);
    if (!r.count) return;
    out.matches += r.count; out.total += 1;
    if (room > 0 || job.names) { out.files.push({ path: rel, count: r.count, lines: r.lines }); room -= r.found; }
  };
  for (const file of walk(files, job.root, fits, skipped)) {
    one(file); changed.delete(file.p.toLowerCase());
    if (out.seen - shown >= TELL_EVERY) { shown = out.seen; tell(false); }
  }
  // A file this very call is about to make isn't on the disk yet.
  for (const [low] of changed) { const p = (job.paths || {})[low], rel = p && slashes(path.win32.relative(job.root, p)); if (rel && !rel.startsWith("..") && !/^[a-z]:/i.test(rel) && fits(rel)) one({ p, rel }); }
  tell(true);
}

/** files: the rules (desk-files.js). -> { files, total, matches, seen, skipped, over }; over: it looked everywhere. */
function search(files, job, { ms = SEARCH_MS, stopped = () => false } = {}) {
  if (job.find === undefined) patternOf(job);      // said here, before a thread is started
  globOf(job.find || job.files);
  const { places, noRead, noWrite, work: own } = files;
  return new Promise((ok, no) => {
    const thread = new Worker(__filename, { workerData: { rules: { places, noRead, noWrite, work: own }, job } });
    let last = { files: [], total: 0, matches: 0, seen: 0, skipped: { closed: 0, secret: 0, folders: [], big: 0 }, over: false };
    const end = (how) => { clearTimeout(clock); clearInterval(watch); thread.removeAllListeners(); thread.on("error", () => {}); thread.terminate(); how(); };
    const clock = setTimeout(() => end(() => ok(last)), ms), watch = setInterval(() => { if (stopped()) end(() => no(new Error("Stopped."))); }, 100);
    thread.on("message", (m) => { last = m; if (m.over) end(() => ok(m)); });
    thread.on("error", (err) => end(() => no(err)));
    thread.on("exit", () => end(() => no(new Error("The search ended before it was done."))));
  });
}

if (!isMainThread && workerData && workerData.job) work(workerData);

module.exports = { search, patternOf, globOf };
