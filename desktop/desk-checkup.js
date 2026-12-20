/* "Check my setup": is everything ready, one line each, with what to do about what isn't. Looks only. */
"use strict";

const LIMIT_MS = 20000;
const within = (p) => { let timer; return Promise.race([p, new Promise((_, no) => { timer = setTimeout(() => no(new Error("no answer")), LIMIT_MS); })]).finally(() => clearTimeout(timer)); };

/** Answers the lines, the ones with a problem first. */
async function checkup({ helper, speech, voiceSettings, voiceWindow, desktop, online, helios }) {
  const { model } = voiceSettings.get(), good = [], bad = [];
  const look = async (what, f) => { try { good.push(`${what}: ${await within(f())}`); } catch (err) { bad.push(`${what}: ${err.message}`); } };
  const no = (why) => { throw new Error(why); };
  await Promise.all([
    look("Windows control", async () => { const t = performance.now(); await helper.call("ping"); return `working (${Math.max(1, Math.round(performance.now() - t))} ms)`; }),
    look("Internet", async () => (online() ? "connected" : no("not connected"))),
    look("Helios", async () => { const h = await helios(); return h.agy ? (h.registered ? "ready" : no("doesn't know Vormir's tools yet. Click Desktop in Vormir's title bar once.")) : no("AGY isn't installed on this PC."); }),
    look("Voice", async () => { if (!speech.has(model)) no("not set up. Open Settings, Voice, and press Get."); await speech.warm(model); return "ready, on this PC"; }),
    look("Microphone", async () => { const { microphones } = await voiceWindow.about(); return microphones.length ? `${microphones.length} found` : no("none was found."); }),
    look("Talk key", async () => desktop.talkKey || no(speech.has(model) ? "not free. Pick another in Settings, Voice." : "works once voice is set up.")),
  ]);
  return [bad.length ? `${bad.length} thing${bad.length === 1 ? "" : "s"} to look at:` : "Everything is ready.", ...bad, ...good].join("\n");
}

module.exports = { checkup };
