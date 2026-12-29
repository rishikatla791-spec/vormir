/* node --test desktop/test: lookups Helios asks for together run together (five took 119 s one after another, 2026-12-30);
   everything that clicks, types, sends or changes something still waits its turn. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");

const mcp = (tool, action = "call") => ({ name: "mcp", arguments: { action, tool } });
const browser = (name) => ({ name, arguments: {} });

/** Sends the calls at once; says when each began and ended at the app, and what came back. */
async function run(t, calls, slow = 150) {
  const log = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      const { id } = JSON.parse(body);
      log.push(`+${id}`);
      setTimeout(() => { log.push(`-${id}`); res.writeHead(200).end(JSON.stringify({ jsonrpc: "2.0", id, result: { of: id } })); }, slow);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const child = spawn(process.execPath, [path.join(__dirname, "..", "mcp-bridge.js")], { env: { ...process.env, VORMIR_MCP_URL: `http://127.0.0.1:${server.address().port}/mcp`, VORMIR_MCP_TOKEN: "a".repeat(32) }, windowsHide: true });
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  calls.forEach((params, i) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: i + 1, method: "tools/call", params }) + "\n"));
  child.stdin.end();                       // it still answers everything before it ends
  await new Promise((r) => child.on("close", r));
  const answers = out.trim().split("\n").map((l) => JSON.parse(l));
  assert.ok(answers.every((a) => a.result.of === a.id), "each answer has its own question's number");
  assert.deepEqual(answers.map((a) => a.id).sort((a, b) => a - b), calls.map((_, i) => i + 1));
  let now = 0, most = 0;
  for (const l of log) { now += l[0] === "+" ? 1 : -1; most = Math.max(most, now); }
  return { log, most };
}

test("lookups asked for together run together", async (t) => {
  assert.equal((await run(t, [mcp("ask_wiki_question"), mcp("search-flight"), mcp("trivago-accommodation-search"), mcp("", "find"), mcp("", "servers")])).most, 5);
});

test("what sends or changes something waits its turn, in the order asked", async (t) => {
  const { log, most } = await run(t, [mcp("send_message"), mcp("create_page"), mcp("search_and_replace"), mcp("execute_sql"), mcp("echo")], 30);
  assert.equal(most, 1);
  assert.deepEqual(log, ["+1", "-1", "+2", "-2", "+3", "-3", "+4", "-4", "+5", "-5"]);
});

test("the browser and the desktop stay in order, also between lookups", async (t) => {
  const { log } = await run(t, [mcp("get_page"), mcp("list_pages"), browser("browser_click"), browser("browser_read"), mcp("get_page"), mcp("list_pages")], 60);
  assert.deepEqual(log.slice(4, 8), ["+3", "-3", "+4", "-4"]);
  assert.deepEqual(new Set(log.slice(0, 2)), new Set(["+1", "+2"]));
  assert.deepEqual(new Set(log.slice(8, 10)), new Set(["+5", "+6"]));
});

test("never more than eight at once", async (t) => {
  assert.equal((await run(t, Array.from({ length: 20 }, () => mcp("get_page")), 40)).most, 8);
});
