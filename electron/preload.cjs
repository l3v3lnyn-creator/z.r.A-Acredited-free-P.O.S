"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("pos", {
  isDesktop: true,
  platform: process.platform,
  getVersion: () => ipcRenderer.invoke("pos:get-version"),
  printHtml: (html, options) => ipcRenderer.invoke("pos:print-html", html, options),
  exportDiagnostics: (report) => ipcRenderer.invoke("pos:export-diagnostics", report),
});
