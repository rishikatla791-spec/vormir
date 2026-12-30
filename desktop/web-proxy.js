/* Windows may be set to look for a proxy by itself (it is by default). On a hotspot nobody answers that question, and the
   first page after a start or a change of network waited 16 to 21 seconds for it. A network that has one answers at once.

   ready(session) waits for the answer only for a moment. Without one the session goes straight to the net; should a proxy
   turn up after all, now or on the next network, it is used from then on. Where there was one before, it waits longer. */
"use strict";

const SOON_MS = 1500;
const PATIENT_MS = 20000;
const AGAIN_MS = 60000;
const ASKED = "https://example.com/";      // only a name to ask about: nothing is sent there
const PROBE = "vormir-proxy-probe";        // stays on Windows' own setting, so it always knows

const direct = new Set();                  // sessions that go without a proxy for now
let seen = false;                          // this computer has been behind a proxy since Vormir started
let watch = null;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const isDirect = (said) => said.trim().toUpperCase() === "DIRECT";
const ask = (ses) => ses.resolveProxy(ASKED).then((said) => { const it = String(said || "DIRECT"); if (!isDirect(it)) seen = true; return it; }, () => "DIRECT");
const theProbe = () => require("electron").session.fromPartition(PROBE);

/** Every session that goes without one takes the proxy that turned up. */
async function follow(probe) {
  if (!direct.size || isDirect(await ask(probe))) return;
  const all = [...direct];
  direct.clear();
  await Promise.all(all.map((ses) => ses.setProxy({ mode: "system" })));
}

/** probe: who is asked once the session itself goes without; the times are for the tests. */
async function ready(ses, { probe = theProbe(), soonMs = SOON_MS, patientMs = PATIENT_MS, againMs = AGAIN_MS } = {}) {
  // Each session looks for itself, and again after a change of network: another one's answer says nothing about this one.
  if (!direct.has(ses)) {
    if (await Promise.race([ask(ses), pause(seen ? patientMs : soonMs).then(() => null)])) return;
    direct.add(ses);
    await ses.setProxy({ mode: "direct" });
  }
  follow(probe).catch(() => {});
  if (!watch) { watch = setInterval(() => follow(probe).catch(() => {}), againMs); watch.unref(); }
}

module.exports = { ready };
