# Android APK

Capacitor wrapper around the Lusaka POS web app. The Android project lives
outside this repository at `C:\Users\CHOLAR\Projects\lusaka-pos-android`
(build steps: `BUILD.md` there).

## Current release

| Item | Value |
|---|---|
| File | `installer/LusakaPOS-1.4.apk` |
| Package | `com.lusakapos.app` |
| Version | 1.4 (versionCode 5) |
| Size | 13.2 MB |
| SHA-256 | `C97E9E4CC04D48E1527164717217FB3E7FA0F70C704908B244AC06A2B8EB43F2` |
| Android | 7.0+ (minSdk 24), targetSdk 36 |
| Web bundle | current `src/` build, includes the 42 bundled product photos |

v1.4 adds catalogue reconciliation: archived or deleted products are removed
from the local database on refresh, together with their orphan stock rows.

The web app is compiled into the APK, so it starts and runs fully offline;
only Supabase sync calls need connectivity.

## Signing

Signed with a new release key, created for v1.2:

- Keystore: `C:\Users\CHOLAR\Documents\LusakaPOS-keystore\lusakapos-v12.keystore`
- Alias: `lusakapos`
- Cert SHA-256: `F3:54:5A:3F:A5:DF:78:07:54:3A:A9:AE:E9:AA:5A:C3:67:73:F8:FC:B4:41:B2:FE:DB:75:4D:C4:57:07:B6:0F`

The password is **not** in this repository; it is recorded in
`KEYSTORE-README.txt` next to the keystore. Move it to a password manager.

### Upgrade warning

The v1.1 APK was signed with an older keystore whose password was lost, so
v1.2+ cannot install over it. Uninstall the old v1.1 app first — that deletes
its local data (export a backup from inside the app before uninstalling).
v1.4 is signed with the same key as v1.2/v1.3 and upgrades them in place.

## Install

1. Copy `LusakaPOS-1.4.apk` to the device.
2. Open it and allow "Install unknown apps" for the file manager.
3. Tap Install.

Distribution is sideload-only: no Google Play listing or Play App Signing is
configured, and the bundle contains the Supabase URL + anon key (normal for
this architecture — rotate the anon/publishable key before any public
distribution).
