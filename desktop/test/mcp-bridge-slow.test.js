/* node --test desktop/test: the bridge in Helios's settings (mcp-bridge.js) tells a slow step from a closed app, so
   Helios never tells the user the app isn't running while it is. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ask = (url, body, env = {}) => new Promise((ok) => {
  const child = spawn(process.execPath, [path.join(__dirname, "..", "mcp-bridge.js")], { env: { ...process.env, VORMIR_MCP_URL: url, VORMIR_MCP_TOKEN: "a".repeat(32), VORMIR_MCP_TIMEOUT_MS: "300", ...env }, windowsHide: true });
  let out = "";
  child.stdout.on("data", (d) => { out += d; if (out.includes("\n")) { child.kill(); ok(JSON.parse(out.split("\n")[0])); } });
  child.stdin.write(JSON.stringify(body) + "\n");
});

test("a step the app is still working on is said to be slow, never that the app isn't running", async (t) => {
  const server = http.createServer(() => { /* never answers */ });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/mcp`;
  const said = await ask(url, { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "browser_read", arguments: {} } });
  assert.equal(said.id, 7);
  assert.match(said.result.content[0].text, /is running, but this step took longer/);
  assert.doesNotMatch(said.result.content[0].text, /is not running/);
});

test("an app that isn't there is said not to be running", async () => {
  const server = http.createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  await new Promise((r) => server.close(r));
  const said = await ask(`http://127.0.0.1:${port}/mcp`, { jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "browser_read", arguments: {} } });
  assert.match(said.result.content[0].text, /is not running/);
});
