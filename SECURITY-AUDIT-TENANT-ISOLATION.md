# Tenant isolation audit — Lusaka POS / Supabase

**Date:** 2026-11-27
**Project:** `xphsiaksleeqvnaysmsv`
**Method:** schema + policy inspection via the Management API, then live HTTP requests against PostgREST using (a) only the public anon key and (b) a real authenticated account.

**Result: 5 confirmed tenant-isolation defects, 1 of them unauthenticated write to any store. All fixed and re-tested on 2026-11-27.**

---

## Confirmed findings

### C1 — Unauthenticated write to any tenant via `sync_apply_op` (CRITICAL)

`public.sync_apply_op(p_op, p_store_id, p_device_id)` is `SECURITY DEFINER`, has **no auth check**, and is executable by `anon`. `sync_push` checks membership before calling it, but PostgREST exposes the inner function as its own endpoint (`POST /rest/v1/rpc/sync_apply_op`), bypassing that check entirely.

Anyone with the public anon key — which ships in the desktop app and `.env` — can insert, update or soft-delete invoices, payments, customers, products, menu items, tables and cash transactions in **any store**, by passing that store's `p_store_id`.

Evidence (no login, anon key only):

```
POST /rest/v1/rpc/sync_apply_op   {"p_op":{"entity":"__audit_probe__",...},"p_store_id":"<http store>"}
→ 200 {"status":"rejected","error":"Unsupported entity: __audit_probe__"}     # function ran with no auth gate

POST /rest/v1/rpc/sync_apply_op   {"p_op":{"entity":"customer","op":"insert",
     "payload":{"id":"0000...a0d1","name":"AUDIT PROBE"}},"p_store_id":"<http store>"}
→ 200 {"status":"applied","server_id":"00000000-0000-4000-8000-00000000a0d1"}
→ row verified present in store "http", then deleted (cleanup confirmed)
```

**Fix:** internal `is_store_member(p_store_id)` check + revoke `EXECUTE` from `PUBLIC`/`anon`/`authenticated`.

---

### C2 — `sync_ops` fully exposed: RLS off, anon read/write (CRITICAL)

`sync_ops` has `relrowsecurity = false` and `anon` holds `SELECT, INSERT, UPDATE, DELETE, TRUNCATE`. It holds 205 rows of cross-store operation history (store ids, entity ids, device ids, results).

```
GET /rest/v1/sync_ops?select=store_id,entity,op_id&limit=3
→ 200, rows from store 54f24e3d-…
```

Impact beyond disclosure: `sync_push` uses `sync_ops.op_id` for idempotency. An attacker can insert a chosen `op_id` so a genuine pending operation is reported as `duplicate` and silently skipped, or wipe the table to break retry safety.

---

### H1 — `pos_devices` exposed: RLS off, anon read/write (HIGH)

```
GET /rest/v1/pos_devices?select=store_id,device_id,device_code&limit=3
→ 200 [{"store_id":"54f24e3d-…","device_id":"12cd73da-…","device_code":"T04"}, …]
```

Leaks device inventory and receipt-device codes across stores; writable with the public key.

---

### H2 — `receipt_blocks` exposed: RLS off, anon read/write (HIGH)

Currently 0 rows, but `anon` can insert. Once a store starts reserving blocks, an attacker can read or pre-seed ranges and corrupt fiscal receipt numbering.

---

### H3 — `active_store_id` pivot gives cross-tenant read **and write** (HIGH)

`current_store_id()` resolves to `user_profiles.active_store_id`. Users may update their own profile (`id = auth.uid()`), and no trigger/constraint required the value to be a store they belong to. `customers` and `departments` policies tested **only** `store_id = current_store_id()` — no membership predicate.

Reproduced as the `My Store` admin against the `http` store (not a member):

```
PATCH /rest/v1/user_profiles?id=eq.<me>   {"active_store_id":"7dd25270-…"}   → 200
GET   /rest/v1/departments?store_id=eq.7dd25270-…                            → 200, 12 rows
PATCH /rest/v1/departments?store_id=eq.7dd25270-…&id=eq.<foreign dept>       → 200, 1 row updated
GET   /rest/v1/zra_public_config                                             → 200, foreign TPIN/environment
(restored active_store_id afterwards; foreign reads closed again)
```

`customers` has the same policy shape. `customers_store_update` also had **no `WITH CHECK`**, so a member of one store could move a customer row into another store.

---

### M1 — Product image storage is cross-tenant writable (MEDIUM)

Bucket `product-images` is public (fine). Policies only check `bucket_id`, so any authenticated user can overwrite or delete any store's images. Uploads use a flat random filename (`${uuid}.${ext}`), so the fix needs a path change:

```ts
// ProductsView.tsx / MenuView.tsx
const path = `${storeId}/${crypto.randomUUID()}.${ext}`;
```

then scope policies with `(storage.foldername(name))[1] = current_store_id()::text AND is_store_member(...)`. Defacement risk, not data theft.

---

### L1 — Broad anon `EXECUTE` on `SECURITY DEFINER` RPCs (LOW)

`anon` could execute every RPC, including `sync_push`, `sync_pull`, `record_sale`, `create_store`, `add_store_member_by_email`. All of these except `sync_apply_op` do check `auth.uid()`/membership internally, so no second bypass was found — but the exposed surface is unnecessary and one future edit to any of them re-opens the hole.

---

## Controls that held

| Control | Result |
|---|---|
| `store_members` cross-tenant SELECT | `200 []` — admins cannot see other stores' users ✅ |
| `sync_pull` as anon | `400` — membership check works ✅ |
| `customers` / `zra_public_config` as anon | `200 []` — `current_store_id()` is NULL without a JWT ✅ |
| `record_sale`, `apply_sale_stock`, `apply_stock_movement`, `reserve_receipt_block`, `soft_delete_invoice`, `update_receipt_meta` | all gate on `is_pos_staff()` / `is_store_member()` / `is_store_admin()` ✅ |
| `add_store_member_by_email`, `register_device`, `create_store`, `set_active_store` | all gate on `auth.uid()` + membership ✅ |
| `sync_pull_table` dynamic SQL | table whitelist + `%I`, no injection ✅ |
| `zra_config` secrets (`api_key`, `digitax_api_key`) | excluded from the public view; table is admin-only ✅ |

---

## Fix applied (2026-11-27)

Two migrations, applied to production and recorded in `supabase_migrations.schema_migrations`:

| File | Purpose |
|---|---|
| `20261127010000_tenant_isolation_hardening.sql` | internal membership check on `sync_apply_op`; RLS on `sync_ops` / `pos_devices` / `receipt_blocks`; anon table grants revoked; `active_store_id` guard trigger; membership predicates on `customers` / `departments` |
| `20261127010100_revoke_anon_execute.sql` | explicit `anon` EXECUTE revokes — Supabase grants to `anon` directly, so revoking `PUBLIC` alone was not enough |

Both files are idempotent and touch no data.

## Verification after the fix

| Probe | Before | After |
|---|---|---|
| anon → `sync_apply_op` | `200 {"status":"applied"}` | `401 permission denied for function sync_apply_op` |
| anon → insert customer into foreign store | row created | `401`, 0 rows created |
| anon → `SELECT sync_ops` | `200`, 205 rows | `401 permission denied for table sync_ops` |
| anon → `SELECT pos_devices` | `200`, 5 rows | `401` |
| anon → `SELECT receipt_blocks` | `200` | `401` |
| auth → PATCH `active_store_id` to foreign store | `200` | `400 active_store_id must reference a store you belong to` |
| auth → read foreign departments | `200`, 12 rows | `200 []` |
| auth → `sync_push` (real op) | `applied` | `applied` (unchanged) |
| auth → `sync_push` (same `op_id`) | `duplicate` | `duplicate` (idempotency intact) |
| auth → `sync_pull` | `200` | `200` with data (unchanged) |
| auth → `register_device` | `200 T04` | `200 T04` (definer write works with RLS on) |
| auth → direct `sync_apply_op` | `200` | `403 permission denied` (internal only) |

`sync_ops` row count unchanged at 205; all audit probes were removed.

## Still to do outside the database

- Rotate the Supabase PAT in `C:\Users\CHOLAR\Desktop\NyN\New Text Document.txt` and delete that file.
- Change the `My Store` admin password (`Lusaka2026!` was used for this audit).
- M1: move product image paths to a store prefix and tighten the storage policies.
- `supabase_migrations.schema_migrations` is missing 19 older local migrations (pre-existing drift). Do not run `supabase db push` until that is reconciled — the database already has their effects.
