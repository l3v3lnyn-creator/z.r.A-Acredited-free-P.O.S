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
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const APP_SCHEME = "app";
const APP_HOST = "pos";
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const DIST_DIR = path.join(__dirname, "..", "dist");
const ICON_PATH = path.join(DIST_DIR, "icon-512.png");
const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL || "http://localhost:5173";
const isDev = !app.isPackaged;

let mainWindow = null;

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

      return net.fetch(pathToFileURL(target).toString());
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
// IPC
// ---------------------------------------------------------------------------

function registerIpc() {
  ipcMain.handle("pos:get-version", () => app.getVersion());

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
    registerAppProtocol();
    setupPermissions();
    registerIpc();
    Menu.setApplicationMenu(null);
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
