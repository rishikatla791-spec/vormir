/* Run by voice-window.test.js inside Electron: the real voice window, with a recording as its microphone.
   Nothing is shown and nothing is heard (the voice speaks at volume 0). Prints one line of JSON. */
"use strict";
const { app } = require("electron");
const { Voice } = require("../desk-voice");
const { VoiceWindow } = require("../desk-voice-window");
const { Speech } = require("../desk-speech");
const { clean } = require("../desk-voice-settings");
const { parse } = require("../desk-phrases");

app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.commandLine.appendSwitch("use-file-for-fake-audio-capture", `${process.env.VX_WAV}%noloop`);
// The audio process may not read files: for this test only, it runs where it can.
app.commandLine.appendSwitch("disable-features", "AudioServiceOutOfProcess,AudioServiceSandbox");
const dir = process.env.VORMIR_VOICE_DIR;

app.whenReady().then(async () => {
  const out = { phases: [], levels: 0, said: [], notes: [], clip: null, ms: null }, end = (extra) => { console.log(`RESULT ${JSON.stringify({ ...out, ...extra })}`); speech.stop(); app.exit(0); };
  const speech = dir ? new Speech({ dir: () => dir }) : { has: () => true, warm: async () => {}, hear: async () => "Mute.", stop() {} };
  let over = 0, voice = null;
  const win = new VoiceWindow({ onHeard: (ev) => {
    if (ev.type === "level") out.levels = Math.max(out.levels, ev.level);
    if (ev.type === "clip") { over = performance.now(); out.clip = { spoke: ev.spoke, seconds: ev.samples.length / 16000 }; }
    voice.heard(ev);
  } });
  voice = new Voice({ speech, tell: (o) => win.tell(o), settings: () => clean({ model: process.env.VX_MODEL || "small" }), prompt: async () => require("../desk-voice-files.json").expect,
    onChange: () => { const { phase } = voice.state(); if (out.phases.at(-1) !== phase) out.phases.push(phase); }, onNote: (t) => { out.notes.push(t); finish(); }, onStop: () => finish(), onSaid: (t) => { out.ms = Math.round(performance.now() - over); out.said.push(t); finish(); } });
  const finish = async () => {
    const known = await win.about();
    win.tell({ do: "speak", id: 1, text: "Hello.", voice: "", rate: 2, language: "en", volume: 0 });
    const spoken = await new Promise((r) => { const t = setTimeout(() => r("never"), 8000); const was = voice.heard.bind(voice); voice.heard = (ev) => { if (ev.type === "spoken") { clearTimeout(t); r(ev.why || "ended"); } else was(ev); }; });
    end({ spoken, voices: known.voices.length, microphones: known.microphones.length, steps: out.said.length ? parse(out.said[0], { now: new Date(2026, 11, 20, 14), region: "IN", front: true, apps: [], windows: [] }) : null });
  };
  voice.toggle();
  setTimeout(() => end({ timeout: true }), 40000);
});
