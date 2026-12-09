# Production hardening — round 2

Implemented in order, verifying with `npx tsc -b --force` after each phase and the
unit + E2E suites at the end.

1. **Shift safety** — error boundary, idle auto-lock, stale-backup reminder. ✅
2. **Audit trail** — local `audit_events` table, actor context, activity log tab. ✅
3. **Stock take** — counted sessions with variance posting to stock. ✅
4. **Supplier ledger posting** — receiving a PO posts Dr Inventory / Cr Payables. ✅
5. **Suppliers + auto-update** — supplier directory tied to POs, and update
   scaffolding. Code signing still needs a certificate (documented). ✅
   *(signing blocked on a real certificate; updater is wired and disabled in dev)*

Design constraints: everything works offline, local-first, small edits, no schema
change to existing tables (new Dexie versions only).

## What each phase added

### 1. Shift safety
- `src/components/ErrorBoundary.tsx`, wrapped around the app in `main.tsx`, so a
  render error shows a recovery screen instead of a blank till.
- `src/hooks/useIdleLock.ts` + `src/components/LockScreen.tsx`: auto-lock after
  `idle_lock_minutes` (default 15) with no input; unlock re-checks the signed-in
  user's password. A manual `Lock till` palette command also exists.
- `src/components/BackupReminder.tsx`: banner when the till has never been backed
  up or the last backup is stale. `recordBackup` runs after every saved export.

### 2. Audit trail
- Dexie v13 `audit_events` table (`[store_id+created_at]`), local only.
- `src/lib/audit.ts`: `setAuditActor` (wired in `App.tsx`), `logAudit` (never
  throws, never blocks the action), `listAuditEvents`.
- Logged: sale void/refund/payment/discount, stock adjustment, stock take,
  shift close, PO create/receive, supplier create/update/archive, user
  create/update/password reset/permissions, backup export/restore.
- `Management → Activity Log` tab (`src/components/AuditLogPanel.tsx`) with
  search, action filter, refresh and CSV export.
- A backup includes audit rows automatically because `buildBackup` walks
  `db.tables`.

### 3. Stock take
- Dexie v15 `stock_takes` / `stock_take_lines`, `src/lib/repo/stockTakes.ts`.
- `Inventory → Stock Take`: start a session (snapshots system quantity per
  product/location), enter counts, save, then post.
- Posting applies each non-zero variance through `adjustStock` with reason
  `count_correction`, so stock history and the sync outbox stay authoritative.
  Uncounted lines are ignored; posted sessions are read-only.

### 4. Supplier ledger posting
- `postPurchaseReceiptJournal` in `src/lib/accounting.ts` posts
  Dr Inventory 1200 / Cr Accounts Payable 2000 once per receiving event, with
  `source: "purchase"` and the receipt id as source id (idempotent).
- Called after receiving a PO; failures are logged, never block receiving.

### 5. Suppliers + auto-update
- Dexie v14 `suppliers`, `src/lib/repo/suppliers.ts` (local-only directory:
  duplicate-name check, archive instead of delete, audited).
- `Inventory → Suppliers` CRUD; purchase-order create/view can name a supplier.
  Queued PO payloads keep `supplier_id: null` so the server FK cannot fail.
- `electron-updater` in `electron/main.cjs`: checks GitHub Releases 12 s after a
  packaged start, downloads in the background, then asks to restart. Skipped in
  dev and when `LUSAKA_DISABLE_UPDATES=1`. Feed configured in
  `package.json` `build.publish`.
- `DESKTOP_INSTALL.md` updated: auto-update behaviour and the code-signing
  requirement (Windows will not install an update from a changed publisher).
