/* The "vormir" MCP server in Helios's (AGY's) settings: a stdio bridge to the
   Vormir desktop app's connectors.

   AGY reads MCP servers only from its own settings, so the app registers this
   bridge there once (with the user's OK, from the app). AGY starts it with each
   session; it forwards every request to the running app's connector server
   (desktop/connectors.js), found through ~/.vormir/connector.json, which the app
   writes on launch and removes on quit (or, for the app that started this turn,
   through VORMIR_MCP_URL in the environment). With the app closed it answers with no
   tools, so AGY sessions outside Vormir never wait on a server that isn't there.

   Run by Electron as Node: ELECTRON_RUN_AS_NODE=1 electron mcp-bridge.js */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const readline = require("node:readline");

const CONNECTION = path.join(os.homedir(), ".vormir", "connector.json");
const TIMEOUT_MS = Number(process.env.VORMIR_MCP_TIMEOUT_MS) > 0 ? Number(process.env.VORMIR_MCP_TIMEOUT_MS) : 120000;   // tests set it shorter

const VALID_URL = /^http:\/\/127\.0\.0\.1:\d+\/mcp$/;

// The app that started this Helios turn passes its own server down (VORMIR_MCP_URL and
// VORMIR_MCP_TOKEN, through app.py and AGY); otherwise the running app's file says where it is.
function connection() {
  const url = process.env.VORMIR_MCP_URL || "", token = process.env.VORMIR_MCP_TOKEN || "";
  if (VALID_URL.test(url) && /^[0-9a-f]{32,128}$/.test(token)) return { url, token };
  try {
    const c = JSON.parse(fs.readFileSync(CONNECTION, "utf8"));
    return c && typeof c.url === "string" && VALID_URL.test(c.url) && typeof c.token === "string" ? c : null;
  } catch (e) {
    return null;
  }
}

function forward(conn, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(conn.url);
    const req = http.request({
      host: u.hostname, port: u.port, path: u.pathname, method: "POST", timeout: TIMEOUT_MS,
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${conn.token}`, "Content-Length": Buffer.byteLength(body) },
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("timeout", () => req.destroy(Object.assign(new Error("The Vormir app took too long to answer."), { slow: true })));
    req.on("error", reject);
    req.end(body);
  });
}

// What the bridge says by itself when the app is not running.
function offline(msg) {
  if (msg.id === undefined || msg.id === null) return null;
  switch (msg.method) {
    case "initialize":
      return { jsonrpc: "2.0", id: msg.id, result: {
        protocolVersion: (msg.params && msg.params.protocolVersion) || "2025-06-18",
        capabilities: { tools: {} }, serverInfo: { name: "vormir", version: "0.1.0" } } };
    case "ping": return { jsonrpc: "2.0", id: msg.id, result: {} };
    case "tools/list": return { jsonrpc: "2.0", id: msg.id, result: { tools: [] } };
    case "tools/call": return { jsonrpc: "2.0", id: msg.id, result: {
      content: [{ type: "text", text: "The Vormir desktop app is not running, so its connectors are not available." }], isError: true } };
    default: return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `No method ${msg.method}` } };
  }
}

// What it says when the app is running but a step took longer than it waits.
function slow(msg) {
  if (msg.id === undefined || msg.id === null) return null;
  if (msg.method !== "tools/call") return offline(msg);
  return { jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: `The Vormir desktop app is running, but this step took longer than ${TIMEOUT_MS / 60000} minutes and was given up. Don't tell the user the app isn't running: say this step took too long, and try it once more or another way.` }], isError: true } };
}

function write(obj) { if (obj) process.stdout.write(JSON.stringify(obj) + "\n"); }

/* Helios asks for several lookups at once, and they may run at once. Only tools of the user's MCP servers whose name says
   they look something up and change nothing: clicks, typing, sending and any name this doesn't know keep their order. This
   decides only the order. What may be sent or deleted is decided in mcp_rules.py. */
const AT_ONCE = 8;
const LOOKS = new Set("ask search find get list read fetch lookup query describe view browse trends".split(" "));
const CHANGES = new Set(("send post reply publish share forward notify invite message comment email delete remove clear reset cancel create add update edit set make move start run execute open close write "
  + "save insert patch put upload replace click type fill navigate press take install merge transfer pay buy book order").split(" "));
function onlyLooks(line) {
  try {
    const { method, params } = JSON.parse(line);
    if (method !== "tools/call" || params.name !== "mcp") return false;
    const { action, tool } = params.arguments;
    if (action !== "call") return action === "find" || action === "servers";
    const words = String(tool).replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/);
    return words.some((w) => LOOKS.has(w)) && !words.some((w) => CHANGES.has(w));
  } catch (e) { return false; }          // not a call it understands: handle() answers it, in its turn
}

async function handle(line) {
  let msg;
  try { msg = JSON.parse(line); } catch (e) { write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); return; }
  const conn = connection();
  if (!conn) { (Array.isArray(msg) ? msg : [msg]).map(offline).forEach(write); return; }
  try {
    const res = await forward(conn, JSON.stringify(msg));
    if (res.status === 202 || !res.text.trim()) return;
    if (res.status !== 200) throw new Error(`The Vormir app answered ${res.status}.`);
    const out = JSON.parse(res.text);
    (Array.isArray(out) ? out : [out]).forEach(write);
  } catch (err) {
    // A step that took too long: the app is running, so it isn't said to be closed.
    if (err && err.slow) { (Array.isArray(msg) ? msg : [msg]).map(slow).forEach(write); return; }
    // The app closed or restarted: answer as if it were not running.
    (Array.isArray(msg) ? msg : [msg]).map(offline).forEach(write);
  }
}

const rl = readline.createInterface({ input: process.stdin });
let turn = Promise.resolve();       // done when everything that had to come first has ended
let together = [];                  // the lookups running since then
const close = () => { turn = Promise.all([turn, ...together]); together = []; };
rl.on("line", (line) => {
  if (!line.trim()) return;
  if (!onlyLooks(line)) { close(); turn = turn.then(() => handle(line)); return; }
  if (together.length >= AT_ONCE) close();
  together.push(turn.then(() => handle(line)));
});
rl.on("close", () => { close(); turn.then(() => process.exit(0)); });
