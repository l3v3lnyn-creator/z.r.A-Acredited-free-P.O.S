# Lusaka POS — Windows Desktop App

The POS can run as a native Windows application with a normal installer, a
Start-menu shortcut, and a desktop icon. It is the same React app packaged in
an Electron shell, so every feature (stores, users, sales, ZRA, inventory,
restaurant tables, printing) works exactly as it does in the browser.

## What was added

| File | Purpose |
| --- | --- |
| `electron/main.cjs` | Desktop entry point: window, `app://` protocol, permissions, Bluetooth device picker, printing, single-instance lock, window-state persistence. |
| `electron/preload.cjs` | Safe bridge that exposes `window.pos` (`isDesktop`, `platform`, `getVersion`, `printHtml`). |
| `src/types/desktop.d.ts` | TypeScript types for the desktop bridge. |
| `build/icon.png` | Installer and app icon (generated from `public/icon-512.png`). |
| `package.json` → `build` | electron-builder configuration (NSIS installer, x64). |

## Requirements

- Windows 10 or 11, 64-bit
- Node.js 20 or newer (only needed to build; the installed app does not need Node)

## Run in desktop mode while developing

```powershell
npm.cmd install
npm.cmd run desktop:dev
```

This starts Vite on `http://localhost:5173` and opens it in the desktop shell.
Hot reload still works. Close the app window to stop both processes.

## Build the installer

```powershell
npm.cmd run desktop:build
```

Output:

```
release\LusakaPOS-Setup-1.0.0.exe
```

Double-click that file to install. The installer lets the user choose the
installation folder, creates a desktop shortcut and a Start-menu entry, and can
launch the app when it finishes. It installs per-user by default, so no
administrator password is required.

To produce an unpacked folder for testing instead of an installer:

```powershell
npm.cmd run desktop:pack
```

That creates `release\win-unpacked\Lusaka POS.exe`.

## After installing

- Launch **Lusaka POS** from the desktop or Start menu.
- Sign in with an existing account, or create an account and store.
- Everything is stored in the shared Supabase database; the desktop app is only
  the shell around it. Multiple PCs can sign into different stores at once.

## Printing

- **Bluetooth (BLE) printers:** when the app asks for a device, a native picker
  lists nearby Bluetooth devices. Pair the printer once; the app remembers it.
- **USB / network printers:** receipts open the normal Windows print dialog.
- **Z-report:** at the end of a shift, open **Management → Shift Report** and
  click **Print Z-report** to print the end-of-shift slip (sales, VAT, cash
  reconciliation and variance) on the selected printer.
- **Credit slip:** for a sale on a customer's account, the receipt screen shows
  **Balance due** and a **Print credit slip** button. The same button is in
  **Sales → the sale** while a balance remains.
- Receipt layout and printer selection are configured inside the POS under
  **Settings → Printer**, as before.

## Where data lives on the PC

- Login session and cached settings: `%APPDATA%\Lusaka POS`
- Window size/position: `%APPDATA%\Lusaka POS\window-state.json`
- Uninstalling keeps this folder so a reinstall keeps the session. Delete the
  folder manually to fully reset the app on that PC.

## Important notes

- **Unsigned installer:** the build is not code-signed yet, so Windows SmartScreen
  may show “Windows protected your PC”. Choose **More info → Run anyway**.
  For public distribution, buy a code-signing certificate and set `CSC_LINK` and
  `CSC_KEY_PASSWORD` when building (electron-builder signs automatically).
  Auto-update should only be enabled for signed builds: Windows will not install
  an update whose publisher changes.
- **Auto-update:** packaged builds check GitHub Releases 12 seconds after start,
  download a newer version in the background, and ask the user to restart.
  The feed is configured in `package.json` under `build.publish`. To publish,
  bump `version`, then run `npx electron-builder --win nsis --publish always`
  with a `GH_TOKEN`. Set `LUSAKA_DISABLE_UPDATES=1` to turn checks off on a
  specific PC (for example, a till pinned to a validated version).
- **Password-reset emails:** the desktop origin is `app://pos`, so links in
  Supabase auth emails will not reopen the app. Keep email confirmation disabled
  (as it is now) or use an in-app reset flow.
- **Internet required:** the app talks to Supabase, so the PC needs connectivity.

## Rebuilding after code changes

```powershell
npm.cmd run desktop:build
```

The web build (`dist/`) is regenerated first, then wrapped into a new installer.
A complete installer is roughly 80–85 MB.

## Troubleshooting the build

**`Cannot create symbolic link : A required privilege is not held by the client`**

electron-builder unpacks `winCodeSign-2.6.0.7z`, which contains two macOS
symlinks. On Windows without Developer Mode or an elevated shell, 7-Zip cannot
create them and the build aborts. Either enable Windows Developer Mode, or seed
the cache manually once:

```powershell
$cache = "$env:LOCALAPPDATA\electron-builder\Cache\winCodeSign"
# pick any already-extracted folder (it only failed on the two darwin links)
Copy-Item "$cache\<existing-folder>" "$cache\winCodeSign-2.6.0" -Recurse
```

Then re-run `npm.cmd run desktop:build`. Windows builds only need
`windows-10\x64\signtool.exe` and `rcedit-x64.exe`, which are present.

**`EBUSY: resource busy or locked, watch '...\release\...'`**

Vite was watching electron-builder's output folder. `vite.config.ts` now ignores
`release/**` and `dist/**`; keep that setting.

## Installed location

The per-user installer copies the app to:

```
%LOCALAPPDATA%\Programs\Lusaka POS\Lusaka POS.exe
```

Uninstall from **Settings → Apps → Lusaka POS**, or run the `Uninstall Lusaka POS.exe`
inside that folder.
