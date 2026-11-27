# Production checklist

This POS is a Vite/React frontend backed by Supabase. The steps below turn the
current development copy into a usable shop installation.

## 1. Database

Apply **all** files in `supabase/migrations/` in filename order. The last file,
`20261103090000_harden_core_access.sql`, assumes the earlier tables exist.

Using the Supabase CLI:

```powershell
npx supabase login
npx supabase link --project-ref xphsiaksleeqvnaysmsv
npx supabase db push
```

Or open **SQL Editor** in the Supabase dashboard and run the migrations in
order. A combined copy is also available at `supabase/apply_all.sql`. The
migrations use `IF NOT EXISTS`, so re-running them is safe.

Afterwards verify the anon key cannot read operational tables:

```powershell
$env:SUPABASE_URL="https://xphsiaksleeqvnaysmsv.supabase.co"
$env:SUPABASE_ANON_KEY="<anon-key>"
Invoke-RestMethod "$env:SUPABASE_URL/rest/v1/zra_config?select=*" `
  -Headers @{ apikey = $env:SUPABASE_ANON_KEY; Authorization = "Bearer $env:SUPABASE_ANON_KEY" }
```

The request must not return ZRA rows (an empty array, `401`, or `403` is fine).
`zra_public_config` is readable by signed-in staff and exposes only TPIN,
branch, environment, currency and timestamps.

## 2. Edge functions

Deploy the three functions. They are configured with `verify_jwt = false`
because each one validates the caller itself (or, for first-admin bootstrap,
must be reachable before a user exists).

```powershell
npx supabase functions deploy zra-proxy --no-verify-jwt
npx supabase functions deploy mobile-money --no-verify-jwt
npx supabase functions deploy user-management --no-verify-jwt
```

`zra-proxy` now requires an active `admin`, `manager`, or `cashier` profile.
Manager-only actions are `test`, `retry-all`, `refund`, `product`,
`item-register`, and `stock-movement`.

## 3. First administrator

Use either the bootstrap screen on the login page (after `user-management` is
deployed), or the local script:

```powershell
$env:SUPABASE_SERVICE_ROLE_KEY="<service-role-key>"
node scripts/bootstrap-admin.mjs admin@example.com "a-strong-password" "Shop Owner"
Remove-Item Env:SUPABASE_SERVICE_ROLE_KEY
```

Never put `SUPABASE_SERVICE_ROLE_KEY` in `.env` or in the Vite build.

After signing in, create cashier/manager accounts from **Settings > Users**.

## 4. Frontend deployment

1. Copy `.env.example` to `.env.local` and set the project URL and anon key.
2. Run `npm run build`.
3. Deploy the `dist/` folder over HTTPS (Netlify, Vercel, Cloudflare Pages, or
   any static host). Configure SPA fallback to `index.html` for unknown paths.
4. Set the same `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the host's
   environment settings, then rebuild.
5. Add the production domain to Supabase **Authentication > URL Configuration**
   (Site URL and redirect URLs).

The manifest is already present, so the app can be installed as a PWA. The app
shell can be cached, but **sales still require a live Supabase connection**;
there is no offline sale queue yet.

## 5. Operational settings

In **Settings**, configure:

- company name, address, TIN, phone, email and receipt header,
- currency, tax-inclusive pricing and low-stock alerts,
- ZRA TPIN, branch, device ID, environment and DigiTax/VSDC credentials,
- mobile-money provider credentials and business MSISDN,
- printer connection (USB/network/Bluetooth) and paper width.

Test ZRA and mobile money in sandbox first. Confirm a fiscal receipt and a
mobile-money callback before switching to production credentials.

## 6. Backups and recovery

- Enable Supabase daily backups (and PITR if the plan supports it).
- Export products, customers and settings before a major change.
- Keep the service-role key and database password in a password manager, not in
  the repository or chat.
- Rotate the service-role key immediately if it is ever exposed.

## 7. Go-live checks

- [ ] All migrations applied; `zra_public_config` exists.
- [ ] Anon key cannot read `zra_config`, invoices, inventory or user profiles.
- [ ] `zra-proxy`, `mobile-money` and `user-management` deployed.
- [ ] First admin created; login and sign-out work.
- [ ] Cashier can complete a sale; stock decreases once.
- [ ] Receipt prints and the ZRA QR/receipt URL is correct.
- [ ] Refund/retry actions are manager-only.
- [ ] Backups enabled and restore procedure documented.
- [ ] HTTPS certificate and SPA fallback verified.
