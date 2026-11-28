"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("pos", {
  isDesktop: true,
  platform: process.platform,
  getVersion: () => ipcRenderer.invoke("pos:get-version"),
  printHtml: (html, options) => ipcRenderer.invoke("pos:print-html", html, options),
  // Raw ESC/POS transport (network socket or Windows RAW spooler).
  printRaw: (payload) => ipcRenderer.invoke("pos:print-raw", payload),
  testRaw: (payload) => ipcRenderer.invoke("pos:test-raw", payload),
  listPrinters: () => ipcRenderer.invoke("pos:list-printers"),
});
