/* For the hidden voice window (voice.html): what to do comes in, what was heard goes out. Nothing else. */
"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("vxVoice", {
  onDo: (fn) => { ipcRenderer.on("voice:do", (_e, what) => fn(what)); },
  tell: (what) => ipcRenderer.send("voice:heard", what),
});
