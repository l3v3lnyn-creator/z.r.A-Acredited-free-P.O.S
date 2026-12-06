"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("pos", {
  isDesktop: true,
  platform: process.platform,
  getVersion: () => ipcRenderer.invoke("pos:get-version"),
  printHtml: (html, options) => ipcRenderer.invoke("pos:print-html", html, options),
  printRaw: (payload) => ipcRenderer.invoke("pos:print-raw", payload),
  testRaw: (payload) => ipcRenderer.invoke("pos:test-raw", payload),
  listPrinters: () => ipcRenderer.invoke("pos:list-printers"),
  exportDiagnostics: (report) => ipcRenderer.invoke("pos:export-diagnostics", report),
  saveBackup: (contents) => ipcRenderer.invoke("pos:save-backup", contents),
  openBackup: () => ipcRenderer.invoke("pos:open-backup"),
});
