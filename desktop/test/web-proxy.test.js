/* node --test desktop/test: a network where nobody says whether there is a proxy doesn't hold up the first page. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const FILE = require.resolve("../web-proxy");
const fresh = () => { delete require.cache[FILE]; return require(FILE).ready; };       // as after a start of Vormir
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const PROXY = "PROXY 10.0.0.1:8080";
const answers = (said, ms) => ({ said, async resolveProxy() { await pause(ms); return this.said; } });
const session = (own = answers("DIRECT", 300)) => { const modes = []; return { modes, own, setProxy: async ({ mode }) => { modes.push(mode); }, resolveProxy: () => own.resolveProxy() }; };

test("an answer that comes at once is left to Windows", async () => {
  for (const said of [PROXY, "DIRECT"]) {
    const ses = session(answers(said, 0));
    await fresh()(ses, { probe: answers("DIRECT", 0), soonMs: 100 });
    assert.deepEqual(ses.modes, []);
  }
});

test("another session's quick answer doesn't count for this one", async () => {
  const ses = session();
  await fresh()(ses, { probe: answers("DIRECT", 0), soonMs: 20 });
  assert.deepEqual(ses.modes, ["direct"]);
});

test("without an answer the page goes straight out, and isn't held up again", async () => {
  const ready = fresh(), ses = session(), probe = answers("DIRECT", 200), t = Date.now();
  await ready(ses, { probe, soonMs: 30 });
  assert.ok(Date.now() - t < 200);
  const again = Date.now();
  await ready(ses, { probe, soonMs: 100 });
  assert.ok(Date.now() - again < 80, "the second page doesn't wait at all");
  await pause(300);
  assert.deepEqual(ses.modes, ["direct"]);
});

test("a proxy that turns up late, or on the next network, is used by every session", async () => {
  const late = session();
  await fresh()(late, { probe: answers(PROXY, 80), soonMs: 20 });
  await pause(150);
  assert.deepEqual(late.modes, ["direct", "system"]);
  const ready = fresh(), one = session(), two = session(), probe = answers("DIRECT", 0);
  await Promise.all([one, two].map((ses) => ready(ses, { probe, soonMs: 10, againMs: 60 })));
  probe.said = PROXY;
  await pause(200);
  assert.deepEqual([one.modes, two.modes], [["direct", "system"], ["direct", "system"]], "without a new page being opened");
});

test("where there is a proxy, a slow answer is waited for", async () => {
  const ready = fresh(), times = { probe: answers(PROXY, 0), soonMs: 60, patientMs: 1000 };
  await ready(session(answers(PROXY, 0)), times);
  const slow = session(answers(PROXY, 200));
  await ready(slow, times);
  assert.deepEqual(slow.modes, []);
});

test("a question that fails holds up nothing", async () => {
  const ses = session({ resolveProxy: async () => { throw new Error("no"); } });
  await fresh()(ses, { probe: answers("DIRECT", 0), soonMs: 30 });
  assert.deepEqual(ses.modes, []);
});
