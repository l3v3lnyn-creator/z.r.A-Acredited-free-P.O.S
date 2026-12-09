"use strict";

const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  net,
  protocol,
  session,
  shell,
} = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const nodeNet = require("node:net");
const { spawn } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const log = require("electron-log/main");

// Auto-update is optional at runtime: a build without the module (or a dev
// checkout) still starts normally.
let autoUpdater = null;
try {
  ({ autoUpdater } = require("electron-updater"));
} catch (err) {
  log.warn("electron-updater is not available:", err && err.message);
}

const APP_SCHEME = "app";
const APP_HOST = "pos";
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const DIST_DIR = path.join(__dirname, "..", "dist");
const ICON_PATH = path.join(DIST_DIR, "icon-512.png");
const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL || "http://localhost:5173";
const isDev = !app.isPackaged;

let mainWindow = null;

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------

// Rotating file log in userData/logs, plus crash capture. A shop reporting
// "printing stopped working" can now hand over a real log instead of nothing.
log.transports.file.level = "info";
log.transports.file.maxSize = 5 * 1024 * 1024;
log.transports.console.level = isDev ? "debug" : "warn";
log.errorHandler.startCatching({ showDialog: false });

function safeJson(value) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

// The renderer must be treated as a secure, standard origin so that
// localStorage, Web Bluetooth, WebUSB and the Supabase client all behave the
// same way they do in a normal browser tab.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

// ---------------------------------------------------------------------------
// Window state
// ---------------------------------------------------------------------------

function stateFile() {
  return path.join(app.getPath("userData"), "window-state.json");
}

function readWindowState() {
  try {
    const raw = fs.readFileSync(stateFile(), "utf8");
    const parsed = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null) return parsed;
  } catch {
    // First launch or corrupted state: fall back to defaults.
  }
  return {};
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const bounds = win.getNormalBounds ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(
      stateFile(),
      JSON.stringify({ ...bounds, maximized: win.isMaximized() }),
    );
  } catch {
    // Never let window state persistence break the app.
  }
}

// ---------------------------------------------------------------------------
// app:// protocol
// ---------------------------------------------------------------------------

// Only the bundled shell and Supabase may be reached. Inline styles are needed
// by React/Tailwind, and data/blob images by the receipt QR code and printer
// previews. This is applied to every app:// response so a compromised renderer
// cannot pull remote scripts.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data: https://fonts.gstatic.com",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
  "media-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

async function respondWithCsp(target) {
  const response = await net.fetch(pathToFileURL(target).toString());
  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  return new Response(response.body, { status: response.status, headers });
}

function registerAppProtocol() {
  protocol.handle(APP_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      let pathname = decodeURIComponent(url.pathname || "/");
      if (pathname === "/" || pathname === "") pathname = "/index.html";

      const resolved = path.normalize(path.join(DIST_DIR, pathname));
      const insideDist =
        resolved === DIST_DIR ||
        resolved.toLowerCase().startsWith(DIST_DIR.toLowerCase() + path.sep);

      if (!insideDist) {
        return new Response("Forbidden", { status: 403 });
      }

      let target = resolved;
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        // Single-page app: unknown paths fall back to the shell.
        target = path.join(DIST_DIR, "index.html");
      }

      return await respondWithCsp(target);
    } catch (err) {
      return new Response(`Failed to load resource: ${err}`, { status: 500 });
    }
  });
}

// ---------------------------------------------------------------------------
// Permissions (Bluetooth / USB / serial printers)
// ---------------------------------------------------------------------------

const ALLOWED_PERMISSIONS = new Set([
  "bluetooth",
  "usb",
  "serial",
  "hid",
  "notifications",
  "clipboard-read",
  "clipboard-sanitized-write",
  "fullscreen",
  "media",
]);

function setupPermissions() {
  const ses = session.defaultSession;

  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission));
  });

  ses.setPermissionCheckHandler((_wc, permission) => {
    return ALLOWED_PERMISSIONS.has(permission);
  });

  ses.setDevicePermissionHandler((details) => {
    return ["bluetooth", "usb", "serial", "hid"].includes(details.deviceType);
  });
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

function attachBluetoothPicker(win) {
  win.webContents.on("select-bluetooth-device", (event, deviceList, callback) => {
    event.preventDefault();

    const devices = deviceList.filter((device) => device.deviceName);
    if (!devices.length) {
      callback("");
      return;
    }

    // Chromium only allows one pending selection at a time.
    dialog
      .showMessageBox(win, {
        type: "question",
        title: "Select Bluetooth printer",
        message: "Choose the Bluetooth device to pair with",
        detail:
          "Turn the printer on and keep it close to this PC. BLE (Bluetooth Low Energy) printers are supported.",
        buttons: [...devices.map((d) => d.deviceName), "Cancel"],
        cancelId: devices.length,
        defaultId: 0,
        noLink: true,
      })
      .then(({ response }) => {
        if (response >= 0 && response < devices.length) {
          callback(devices[response].deviceId);
        } else {
          callback("");
        }
      })
      .catch(() => callback(""));
  });
}

function hardenNavigation(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    const allowed = isDev
      ? url.startsWith(DEV_SERVER_URL)
      : url.startsWith(`${APP_ORIGIN}/`) || url === APP_ORIGIN;
    if (allowed) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });
}

function createWindow() {
  const saved = readWindowState();

  mainWindow = new BrowserWindow({
    width: Number.isFinite(saved.width) ? saved.width : 1440,
    height: Number.isFinite(saved.height) ? saved.height : 900,
    x: Number.isFinite(saved.x) ? saved.x : undefined,
    y: Number.isFinite(saved.y) ? saved.y : undefined,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: "#0b211b",
    title: "Lusaka POS",
    autoHideMenuBar: true,
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });

  attachBluetoothPicker(mainWindow);
  hardenNavigation(mainWindow);

  // Surface renderer failures in the same log as main-process events.
  mainWindow.webContents.on("console-message", (_event, level, message, line, sourceId) => {
    if (level >= 2) log.warn(`[renderer] ${message} (${sourceId}:${line})`);
  });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    log.error("renderer process gone", details);
  });
  mainWindow.webContents.on("did-fail-load", (_event, code, description, url) => {
    log.error(`did-fail-load ${code} ${description} ${url}`);
  });

  mainWindow.once("ready-to-show", () => {
    if (saved.maximized) mainWindow.maximize();
    mainWindow.show();
  });

  mainWindow.on("close", () => saveWindowState(mainWindow));
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  if (isDev) {
    mainWindow.loadURL(DEV_SERVER_URL);
    if (process.env.OPEN_DEVTOOLS === "1") {
      mainWindow.webContents.openDevTools({ mode: "detach" });
    }
  } else {
    mainWindow.loadURL(`${APP_ORIGIN}/index.html`);
  }
}

// ---------------------------------------------------------------------------
// Raw ESC/POS transport (port of the WnO POS driver layer)
// ---------------------------------------------------------------------------
//
// Thermal receipt printers speak ESC/POS over a raw TCP socket (usually port
// 9100) or through the Windows spooler with the RAW datatype. Browsers cannot
// open raw sockets, so these handlers live in the main process. This is what
// makes LAN/USB ESC/POS printing actually work on the desktop app instead of
// only opening the system print dialog.

const RAW_CONNECT_TIMEOUT_MS = 8000;
const RAW_WRITE_TIMEOUT_MS = 15000;

function sendRawToNetwork({ host, port, data }) {
  return new Promise((resolve) => {
    const targetHost = String(host || "").trim();
    const targetPort = Number(port) || 9100;
    if (!targetHost) {
      resolve({ ok: false, message: "Enter the printer IP address first" });
      return;
    }
    if (!Buffer.isBuffer(data) || data.length === 0) {
      resolve({ ok: false, message: "Nothing to print" });
      return;
    }

    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(connectTimer);
      clearTimeout(writeTimer);
      try {
        socket.destroy();
      } catch {
        // Already closed.
      }
      resolve(result);
    };

    const socket = nodeNet.connect({ host: targetHost, port: targetPort });
    const connectTimer = setTimeout(
      () => finish({ ok: false, message: `Timed out connecting to ${targetHost}:${targetPort}` }),
      RAW_CONNECT_TIMEOUT_MS,
    );
    let writeTimer = null;

    socket.once("connect", () => {
      clearTimeout(connectTimer);
      writeTimer = setTimeout(
        () => finish({ ok: false, message: "The printer accepted the connection but did not finish the job" }),
        RAW_WRITE_TIMEOUT_MS,
      );
      socket.write(data, (err) => {
        if (err) {
          finish({ ok: false, message: err.message });
          return;
        }
        socket.end();
      });
    });

    socket.once("error", (err) => {
      finish({
        ok: false,
        message: `Could not reach ${targetHost}:${targetPort}`,
        detail: err && err.message ? err.message : String(err),
      });
    });

    socket.once("close", () => {
      finish({ ok: true, message: `Sent ${data.length} bytes to ${targetHost}:${targetPort}` });
    });
  });
}

const RAW_PRINT_PS = String.raw`
param(
  [Parameter(Mandatory = $true)][string]$PrinterName,
  [Parameter(Mandatory = $true)][string]$FilePath
)
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class LusakaRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFOA {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.drv", EntryPoint = "ClosePrinter", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);
  [DllImport("winspool.drv", EntryPoint = "EndDocPrinter", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", EntryPoint = "StartPagePrinter", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", EntryPoint = "EndPagePrinter", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", EntryPoint = "WritePrinter", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

  public static bool SendBytes(string printer, byte[] bytes) {
    IntPtr hPrinter;
    if (!OpenPrinter(printer, out hPrinter, IntPtr.Zero)) return false;
    try {
      DOCINFOA di = new DOCINFOA();
      di.pDocName = "Lusaka POS Receipt";
      di.pDataType = "RAW";
      if (!StartDocPrinter(hPrinter, 1, di)) return false;
      try {
        if (!StartPagePrinter(hPrinter)) return false;
        IntPtr p = Marshal.AllocCoTaskMem(bytes.Length);
        try {
          Marshal.Copy(bytes, 0, p, bytes.Length);
          int written;
          return WritePrinter(hPrinter, p, bytes.Length, out written) && written == bytes.Length;
        } finally {
          Marshal.FreeCoTaskMem(p);
        }
      } finally {
        EndPagePrinter(hPrinter);
        EndDocPrinter(hPrinter);
      }
    } finally {
      ClosePrinter(hPrinter);
    }
  }
}
"@
$bytes = [System.IO.File]::ReadAllBytes($FilePath)
if ([LusakaRawPrinter]::SendBytes($PrinterName, $bytes)) {
  Write-Output "OK"
} else {
  Write-Error "The Windows spooler rejected the raw job for '$PrinterName'."
  exit 1
}
`;

function sendRawToWindowsPrinter({ printerName, data }) {
  return new Promise((resolve) => {
    const name = String(printerName || "").trim();
    if (!name) {
      resolve({ ok: false, message: "Choose an installed Windows printer first" });
      return;
    }
    if (!Buffer.isBuffer(data) || data.length === 0) {
      resolve({ ok: false, message: "Nothing to print" });
      return;
    }

    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const dataFile = path.join(os.tmpdir(), `lusaka-pos-${stamp}.bin`);
    const scriptFile = path.join(os.tmpdir(), `lusaka-pos-${stamp}.ps1`);

    try {
      fs.writeFileSync(dataFile, data);
      fs.writeFileSync(scriptFile, RAW_PRINT_PS, "utf8");
    } catch (err) {
      resolve({ ok: false, message: "Could not prepare the print job", detail: String(err) });
      return;
    }

    const cleanup = () => {
      for (const file of [dataFile, scriptFile]) {
        try {
          fs.unlinkSync(file);
        } catch {
          // Best effort.
        }
      }
    };

    const ps = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptFile,
        "-PrinterName",
        name,
        "-FilePath",
        dataFile,
      ],
      { windowsHide: true },
    );

    let stdout = "";
    let stderr = "";
    ps.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    ps.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    ps.on("error", (err) => {
      cleanup();
      resolve({ ok: false, message: "Could not start the Windows print helper", detail: String(err) });
    });
    ps.on("close", (code) => {
      cleanup();
      if (code === 0 && stdout.includes("OK")) {
        resolve({ ok: true, message: `Sent ${data.length} bytes to "${name}"` });
      } else {
        resolve({
          ok: false,
          message: `Windows could not print to "${name}"`,
          detail: (stderr || stdout).trim().slice(0, 600) || `Helper exited with code ${code}`,
        });
      }
    });
  });
}

async function sendRawJob(payload) {
  const transport = payload && payload.transport;
  const raw = payload && typeof payload.data === "string" ? Buffer.from(payload.data, "base64") : null;
  if (!raw) return { ok: false, message: "Nothing to print" };

  if (transport === "network") {
    return sendRawToNetwork({ host: payload.host, port: payload.port, data: raw });
  }
  if (transport === "usb") {
    return sendRawToWindowsPrinter({ printerName: payload.printerName, data: raw });
  }
  return { ok: false, message: `Unsupported raw transport: ${transport}` };
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

function registerIpc() {
  ipcMain.handle("pos:get-version", () => app.getVersion());

  ipcMain.handle("pos:print-raw", async (_event, payload) => {
    try {
      const result = await sendRawJob(payload || {});
      if (result.ok) {
        log.info(`raw print ok: ${result.message}`);
      } else {
        log.warn(`raw print failed: ${result.message}${result.detail ? ` (${result.detail})` : ""}`);
      }
      return result;
    } catch (err) {
      log.error("raw print threw", err);
      return { ok: false, message: "Raw printing failed", detail: String(err) };
    }
  });

  // TCP reachability check for LAN printers. Unlike an HTTP probe this speaks
  // to the actual raw printing port the job will use.
  ipcMain.handle("pos:test-raw", async (_event, payload = {}) => {
    const host = String(payload.host || "").trim();
    const port = Number(payload.port) || 9100;
    if (!host) return { ok: false, message: "Enter the printer IP address first" };

    return new Promise((resolve) => {
      let settled = false;
      const socket = nodeNet.connect({ host, port });
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve({ ok: false, message: `Timed out connecting to ${host}:${port}` });
      }, RAW_CONNECT_TIMEOUT_MS);

      socket.once("connect", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        resolve({ ok: true, message: `Network printer reachable at ${host}:${port}` });
      });
      socket.once("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        resolve({
          ok: false,
          message: `Could not reach ${host}:${port}`,
          detail: err && err.message ? err.message : String(err),
        });
      });
    });
  });

  ipcMain.handle("pos:list-printers", async (event) => {
    try {
      const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
      if (!win) return [];
      const printers = await win.webContents.getPrintersAsync();
      return printers.map((p) => ({
        name: p.name,
        displayName: p.displayName || p.name,
        description: p.description || "",
        isDefault: Boolean(p.isDefault),
        status: p.status,
      }));
    } catch (err) {
      log.warn("could not list printers", err);
      return [];
    }
  });

  // Writes a single text bundle (app info + renderer report + log tail) to
  // Downloads and reveals it in Explorer so it can be sent to support.
  ipcMain.handle("pos:export-diagnostics", async (_event, report) => {
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const dir = app.getPath("downloads") || app.getPath("userData");
      const file = path.join(dir, `lusaka-pos-diagnostics-${stamp}.txt`);
      const logPath = log.transports.file.getFile().path;

      let logText = "";
      try {
        logText = fs.readFileSync(logPath, "utf8");
      } catch {
        logText = "(no log file yet)";
      }

      const rendererReport = safeJson(report).slice(0, 200_000);
      const contents = [
        "Lusaka POS diagnostics",
        `generated: ${new Date().toISOString()}`,
        `app version: ${app.getVersion()}`,
        `electron: ${process.versions.electron}  chrome: ${process.versions.chrome}  node: ${process.versions.node}`,
        `platform: ${process.platform} ${process.arch}`,
        `packaged: ${app.isPackaged}`,
        `userData: ${app.getPath("userData")}`,
        `log file: ${logPath}`,
        "",
        "--- renderer report ---",
        rendererReport,
        "",
        "--- log (last 200 KB) ---",
        logText.slice(-200 * 1024),
        "",
      ].join("\n");

      fs.writeFileSync(file, contents, "utf8");
      log.info(`diagnostics exported: ${file}`);
      shell.showItemInFolder(file);
      return { ok: true, path: file };
    } catch (err) {
      log.error("diagnostics export failed", err);
      return { ok: false, message: String(err) };
    }
  });

  // Save a full local backup (JSON) wherever the user chooses.
  ipcMain.handle("pos:save-backup", async (event, contents) => {
    try {
      if (typeof contents !== "string") return { ok: false, message: "Nothing to save" };
      const win = BrowserWindow.fromWebContents(event.sender);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const options = {
        title: "Save Lusaka POS backup",
        defaultPath: path.join(
          app.getPath("documents") || app.getPath("downloads"),
          `lusaka-pos-backup-${stamp}.json`,
        ),
        filters: [{ name: "Lusaka POS backup", extensions: ["json"] }],
      };
      const result = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) return { ok: false, canceled: true };
      fs.writeFileSync(result.filePath, contents, "utf8");
      log.info(`backup saved: ${result.filePath}`);
      return { ok: true, path: result.filePath };
    } catch (err) {
      log.error("backup save failed", err);
      return { ok: false, message: String(err) };
    }
  });

  // Pick a backup file and return its text; the renderer validates and restores.
  ipcMain.handle("pos:open-backup", async (event) => {
    try {
      const win = BrowserWindow.fromWebContents(event.sender);
      const options = {
        title: "Open Lusaka POS backup",
        properties: ["openFile"],
        filters: [{ name: "Lusaka POS backup", extensions: ["json"] }],
      };
      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      if (result.canceled || !result.filePaths?.length) return { ok: false, canceled: true };
      const contents = fs.readFileSync(result.filePaths[0], "utf8");
      return { ok: true, path: result.filePaths[0], contents };
    } catch (err) {
      log.error("backup open failed", err);
      return { ok: false, message: String(err) };
    }
  });

  // Print arbitrary receipt HTML. When `silent` is true the job goes straight
  // to `deviceName` without a dialog; otherwise the system print dialog opens.
  ipcMain.handle("pos:print-html", async (_event, html, options = {}) => {
    if (typeof html !== "string" || !html.trim()) {
      return { ok: false, message: "Nothing to print" };
    }

    const printWindow = new BrowserWindow({
      show: false,
      width: 420,
      height: 900,
      webPreferences: { sandbox: true, contextIsolation: true },
    });

    try {
      const encoded = Buffer.from(html, "utf8").toString("base64");
      await printWindow.loadURL(`data:text/html;base64,${encoded}`);

      return await new Promise((resolve) => {
        printWindow.webContents.print(
          {
            silent: Boolean(options.silent),
            deviceName: options.deviceName || undefined,
            printBackground: true,
            margins: { marginType: "none" },
            pageSize: options.pageSize || "A4",
          },
          (success, failureReason) => {
            if (success) {
              log.info(`printed ${options.pageSize || "A4"} job to ${options.deviceName || "default printer"}`);
            } else {
              log.warn(`print failed: ${failureReason || "unknown reason"}`);
            }
            resolve({
              ok: success,
              message: success ? "Sent to printer" : failureReason || "Print failed",
            });
          },
        );
      });
    } catch (err) {
      return { ok: false, message: String(err) };
    } finally {
      if (!printWindow.isDestroyed()) printWindow.destroy();
    }
  });
}

// ---------------------------------------------------------------------------
// Auto-update
// ---------------------------------------------------------------------------

function setupAutoUpdate() {
  if (!autoUpdater) return;
  if (!app.isPackaged) {
    log.info("Auto-update skipped in development");
    return;
  }
  if (process.env.LUSAKA_DISABLE_UPDATES === "1") {
    log.info("Auto-update disabled by LUSAKA_DISABLE_UPDATES=1");
    return;
  }

  autoUpdater.logger = log;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on("checking-for-update", () => log.info("Checking for updates"));
  autoUpdater.on("update-available", (info) => log.info(`Update available: ${info.version}`));
  autoUpdater.on("update-not-available", () => log.info("No update available"));
  autoUpdater.on("error", (err) => log.warn("Update check failed:", err && err.message));
  autoUpdater.on("update-downloaded", async (info) => {
    log.info(`Update ${info.version} downloaded`);
    const options = {
      type: "info",
      buttons: ["Restart and install", "Later"],
      defaultId: 0,
      cancelId: 1,
      title: "Lusaka POS update ready",
      message: `Version ${info.version} is ready to install.`,
      detail: "The till will restart. Save any open sale first.",
    };
    try {
      const result = mainWindow
        ? await dialog.showMessageBox(mainWindow, options)
        : await dialog.showMessageBox(options);
      if (result.response === 0) autoUpdater.quitAndInstall();
    } catch (err) {
      log.warn("Could not prompt for update:", err && err.message);
    }
  });

  // Delay the first check so it never slows down opening the till.
  setTimeout(() => {
    autoUpdater.checkForUpdates().catch((err) => log.warn("Update check failed:", err && err.message));
  }, 12_000);
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    log.info(`Lusaka POS ${app.getVersion()} starting`, {
      electron: process.versions.electron,
      platform: `${process.platform} ${process.arch}`,
      packaged: app.isPackaged,
      userData: app.getPath("userData"),
    });

    registerAppProtocol();
    setupPermissions();
    registerIpc();
    Menu.setApplicationMenu(null);
    createWindow();
    setupAutoUpdate();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
