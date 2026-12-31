/* What the Vormir page may ask of the desktop app: its window, the update check and
   the connectors. Nothing else of Electron or Node reaches the page. */
"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const listen = (channel) => (fn) => {
  const handler = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld("vormirDesktop", {
  platform: process.platform,
  window: {
    minimize: () => ipcRenderer.invoke("win:minimize"),
    toggleMaximize: () => ipcRenderer.invoke("win:toggle-maximize"),
    close: () => ipcRenderer.invoke("win:close"),
    state: () => ipcRenderer.invoke("win:state"),
    onState: listen("win:state"),
  },
  update: { check: () => ipcRenderer.invoke("update:check") },
  dictate: () => ipcRenderer.invoke("dictate"),
  folders: {
    list: () => ipcRenderer.invoke("folders:list"),
    pick: () => ipcRenderer.invoke("folders:pick"),
    remove: (folder) => ipcRenderer.invoke("folders:remove", String(folder)),
    reveal: (folder) => ipcRenderer.invoke("folders:reveal", String(folder)),
  },
  files: { show: (file) => ipcRenderer.invoke("files:show", String(file)) },
  connectors: {
    state: () => ipcRenderer.invoke("connectors:state"),
    bridge: () => ipcRenderer.invoke("connectors:bridge"),
    register: () => ipcRenderer.invoke("connectors:register"),
  },
  desktop: {
    state: () => ipcRenderer.invoke("desktop:state"),
    set: (on) => ipcRenderer.invoke("desktop:set", on === true),
    turn: (phase, text, chatId) => ipcRenderer.invoke("desktop:turn", String(phase), String(text || ""), Number.isInteger(chatId) ? chatId : null),
    asked: () => ipcRenderer.invoke("desktop:asked"),
    instant: (text) => ipcRenderer.invoke("desktop:instant", String(text)),
    said: (text) => ipcRenderer.invoke("desktop:said", String(text)),
    about: () => ipcRenderer.invoke("desktop:about"),
    way: (way) => ipcRenderer.invoke("desktop:way", String(way)),
    onlyMe: (on) => ipcRenderer.invoke("desktop:only-me", on === true),
    note: (app, text) => ipcRenderer.invoke("desktop:note", String(app), String(text)),
    forgetNote: (app, index) => ipcRenderer.invoke("desktop:forget-note", String(app), index),
    check: () => ipcRenderer.invoke("desktop:check"),
    onState: listen("connector:desktop-state"),
    onAsk: listen("desktop:ask"),
    onDid: listen("desktop:did"),
    onWriting: listen("desktop:writing"),
    onHalt: listen("desktop:halt"),
    onStopped: listen("connector:desktop-stopped"),
    // A conversation on WhatsApp on this desktop: a message to send in its chat (desk-talk-here.js).
    onTalkSay: listen("talk:say"),
    talkBegan: (what) => ipcRenderer.invoke("talk:began", what),
    talkRefused: (id, why) => ipcRenderer.invoke("talk:refused", id, String(why)),
  },
  own: {
    state: () => ipcRenderer.invoke("own:state"),
    task: (text) => ipcRenderer.invoke("own:task", String(text)),
    take: (text) => ipcRenderer.invoke("own:take", String(text)),
    drop: (id) => ipcRenderer.invoke("own:drop", id),
    open: () => ipcRenderer.invoke("own:open"),
    allow: () => ipcRenderer.invoke("own:allow"),
    began: (what) => ipcRenderer.invoke("own:began", what),
    refused: (id, why) => ipcRenderer.invoke("own:refused", id, String(why)),
    message: (chatId, text) => ipcRenderer.invoke("own:message", chatId, String(text)),
    watch: () => ipcRenderer.invoke("own:watch"),
    hide: () => ipcRenderer.invoke("own:hide"),
    stop: () => ipcRenderer.invoke("own:stop"),
    endTalk: () => ipcRenderer.invoke("own:end-talk"),
    close: () => ipcRenderer.invoke("own:close"),
    onState: listen("own:state"),
    onBegin: listen("own:begin"),
    onSay: listen("own:say"),
    onHalt: listen("own:halt"),
    onShowChat: listen("own:show-chat"),
    onMine: listen("own:mine"),
  },
  voice: {
    state: () => ipcRenderer.invoke("voice:state"),
    set: (changes) => ipcRenderer.invoke("voice:set", changes),
    install: (model) => ipcRenderer.invoke("voice:install", String(model)),
    cancelInstall: () => ipcRenderer.invoke("voice:cancel-install"),
    remove: (model) => ipcRenderer.invoke("voice:remove", String(model)),
    tryOnce: () => ipcRenderer.invoke("voice:try"),
    hearVoice: (text) => ipcRenderer.invoke("voice:hear-voice", String(text)),
    onProgress: listen("voice:progress"),
    onHandsFree: listen("voice:hands-free"),
  },
  browser: {
    show: (bounds) => ipcRenderer.invoke("browser:show", bounds),
    hide: () => ipcRenderer.invoke("browser:hide"),
    navigate: (url) => ipcRenderer.invoke("browser:navigate", String(url)),
    history: (step) => ipcRenderer.invoke("browser:history", step),
    state: () => ipcRenderer.invoke("browser:state"),
    newTab: (url) => ipcRenderer.invoke("browser:new-tab", url),
    switchTab: (idx) => ipcRenderer.invoke("browser:switch-tab", idx),
    closeTab: (idx) => ipcRenderer.invoke("browser:close-tab", idx),
    onState: listen("connector:browser-state"),
    onOpenRequest: listen("connector:open-browser"),
  },
  onServerExit: listen("server:exit"),
});
