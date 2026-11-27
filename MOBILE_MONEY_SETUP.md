# Mobile Money (USSD / STK prompts) — setup and security

The POS already had a mobile-money integration: the `mobile-money` Edge Function
and the **Send USSD & charge** flow in both register screens. It was running in
**manual mode** with no usable provider credentials, and the tables were readable
and writable with the public anon key.

This guide covers the hardened version in this repository.

> **Do not enable API mode until Steps 1–4 are done.** Until the migration is
> applied, anyone with the anon key (it ships in the web bundle) can read the
> provider secrets and mark payments as paid.

---

## What changed

| File | Change |
| --- | --- |
| `supabase/migrations/20261024120000_harden_mobile_money_access.sql` | Admin-only config, staff read-only payments, anon revoked, `manual` flag, unique payment reference. |
| `supabase/functions/mobile-money/index.ts` | JWT + role check on every staff action, idempotent requests, MTN/Airtel/Zamtel fixes, provider callbacks with signature/token verification, `action=test` credential check. |
| `src/lib/mobileMoney.ts` | Sends the signed-in user's access token instead of the anon key; adds `testMmProvider`. |
| `src/views/SettingsView.tsx` | Repo-style provider fields with hints, a **Test credentials** button per API provider, callback guidance, unused shared environment field removed. |

The GitHub project `sublime247/mobile-money` is **not** used as a service. It is
a Stellar remittance bridge whose collection call requires a Stellar address,
KYC/AML, Postgres, Redis and Stellar keys. Its provider code was used as a
reference for MTN `requesttopay`, Airtel national MSISDN formatting, Airtel's
HTTP Basic token request and MTN callback HMAC verification.

> **The public repo does not contain working provider credentials.** Its
> `.env.example`, `.env.docker` and Kubernetes secret examples contain
> placeholders such as `your_airtel_api_secret` and
> `<base64-encoded-value-here>`. Its sandbox mode uses a mock provider. Copying
> values from the repo cannot authenticate against MTN or Airtel; only the
> provider portals can issue a working key pair.

---

## Step 0 — Rotate the exposed secrets

`mobile_money_config` was selectable with the anon key. Assume any value stored
there before 2026-10-24 is compromised. The invalid Airtel pair that was stored
there (`20035632` / a six-character placeholder) has been removed from the live
row, and **manual mode has been turned back on** so checkout keeps working.

- **Airtel client secret** — the old value was rejected by Airtel with
  `invalid_client` / "Invalid client authentication". Enter a real secret from
  Airtel and press **Test credentials** before enabling API mode.
- **MTN / Zamtel keys** — rotate them in the provider portal if they were ever
  entered.

The migration stops new reads, but it cannot un-leak a value.

---

## Step 1 — Apply the migration

Option A, Supabase CLI (recommended):

```powershell
cd C:\Users\CHOLAR\Downloads\project-bolt-sb1-l3tuqj1y\project
supabase login
supabase link --project-ref xphsiaksleeqvnaysmsv
supabase db push
```

Option B, Dashboard SQL editor: open
`supabase/migrations/20261024120000_harden_mobile_money_access.sql`, paste it
into the SQL editor and run it.

Verify in the dashboard:

```sql
select policyname, roles, cmd
from pg_policies
where tablename in ('mobile_money_config', 'mobile_money_payments');
```

You should see only `admin_*` policies on the config table and
`staff_select_mm_payments` on payments. There must be **no** policy whose role is
`anon` or `public`.

Also confirm the new column exists:

```sql
select column_name from information_schema.columns
where table_name = 'mobile_money_payments' and column_name = 'manual';
```

---

## Step 2 — Deploy the Edge Function

```powershell
supabase functions deploy mobile-money
```

`supabase/config.toml` already sets `verify_jwt = false` for this function
because provider callbacks cannot carry a Supabase session. The function now
performs its own JWT + role check for every staff action.

Rebuild/redeploy the web app too — `src/lib/mobileMoney.ts` now sends the
signed-in user's access token instead of the anon key:

```powershell
npm run build
```

Do Step 1 and Step 2 back-to-back. The old function does not set the new
`manual` flag, so avoid creating manual payments between the migration and the
function deploy; such rows would look like API payments to the new function.

---

## Step 3 — Set the callback secrets

Generate a long random token (32+ characters) and keep it safe:

```powershell
$token = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 40 | ForEach-Object { [char]$_ })
$token
```

Set the function secrets:

```powershell
supabase secrets set MM_CALLBACK_TOKEN="<the token>"
supabase secrets set MTN_CALLBACK_SECRET="<the HMAC secret configured in the MTN portal>"
```

- `MM_CALLBACK_TOKEN` is required for Airtel and Zamtel (their callbacks are not
  signed by the provider; the function re-checks the transaction with the
  provider API before marking a payment successful).
- `MTN_CALLBACK_SECRET` is used to verify the `X-Callback-Signature` /
  `X-MTN-Signature` HMAC on MTN callbacks. If it is not set, MTN callbacks with
  only the URL token still work.

Callback URL pattern:

```
https://xphsiaksleeqvnaysmsv.supabase.co/functions/v1/mobile-money?action=callback&provider=mtn&token=<MM_CALLBACK_TOKEN>
https://xphsiaksleeqvnaysmsv.supabase.co/functions/v1/mobile-money?action=callback&provider=airtel&token=<MM_CALLBACK_TOKEN>
https://xphsiaksleeqvnaysmsv.supabase.co/functions/v1/mobile-money?action=callback&provider=zamtel&token=<MM_CALLBACK_TOKEN>
```

Register the MTN and Airtel URLs in the respective provider portals. The
**Callback URL** field in **Settings → Zamtel Kwacha** is only used by the Zamtel
request body; it is not used for MTN/Airtel.

---

## Step 4 — Provider credentials (Settings → Mobile Money)

Open the app as an **admin**, then Settings → Mobile Money. The values are stored
in `mobile_money_config`; after the migration only admins can read them.

The field hints in Settings show the equivalent `sublime247/mobile-money` env
name, so a value copied from a working deployment is entered in the right box.
The repo's other settings (database, Redis, Stellar, JWT) are not used by this
POS and have been left out of the Settings page.

### MTN MoMo Zambia

From the MTN MoMo developer portal (Collections product):

| Setting | Repo env name | Value |
| --- | --- | --- |
| API User (UUID) | `MTN_API_KEY` | API user created for your subscription |
| API Key | `MTN_API_SECRET` | API key generated for that API user |
| Subscription Key | `MTN_SUBSCRIPTION_KEY` | `Ocp-Apim-Subscription-Key` for the Collections product |
| Target Environment | `MTN_TARGET_ENVIRONMENT` | `mtnzambia` |
| Base URL | `MTN_BASE_URL` | `https://proxy.momoapi.mtn.com` (production) |
| Business phone | — (POS manual mode) | Your MTN merchant number, e.g. `0961234567` |

Notes:

- Sandbox uses `https://sandbox.momodeveloper.mtn.com` and target environment
  `sandbox`. The function auto-corrects `https://momodeveloper.mtn.com` (the
  developer portal, not an API host) to the correct host, but set it explicitly.
- MTN must have your callback URL registered on the subscription; the callback is
  not configured per request.
- MTN requires the API user to be created with a callback host that matches the
  registered callback URL.
- The repo's `MTN_API_KEY` naming is misleading: it is the API **user** UUID.
  The repo's `MTN_API_SECRET` is the API **key**. Entering them the other way
  round produces a 401.

### Airtel Money Zambia

From Airtel Africa (Merchant/Collections API):

| Setting | Repo env name | Value |
| --- | --- | --- |
| Client ID / API Key | `AIRTEL_API_KEY` | Airtel OAuth client ID |
| Client Secret / API Secret | `AIRTEL_API_SECRET` | Airtel OAuth client secret |
| Country | `AIRTEL_COUNTRY` | `ZM` |
| Currency | `AIRTEL_CURRENCY` | `ZMW` |
| Base URL | `AIRTEL_BASE_URL` | `https://openapi.airtel.africa` |
| Business phone | — (POS manual mode) | Your Airtel merchant number, e.g. `0977123456` |

The function tries Airtel's documented JSON token request first and then HTTP
Basic (the method used by `sublime247/mobile-money`) before failing, so a valid
key pair works with either portal style. The subscriber MSISDN is sent in
national form (`0977123456`), and a 2xx response with transaction status `TF` is
treated as a failure.

Airtel returns `{"error":"invalid_client","error_description":"Invalid client
authentication"}` for a wrong pair. That is a provider-side credential problem,
not a POS bug: generate a new key pair in the Airtel developer portal and press
**Test credentials**.

### Zamtel Kwacha

| Setting | Value |
| --- | --- |
| API Key | Zamtel API key / bearer token |
| Merchant Code | Zamtel merchant/short code |
| Base URL | `https://api.zamtel.co.zm` (confirm with Zamtel) |
| Business phone | Your Zamtel merchant number, e.g. `0955123456` |

Zamtel's public collection API is less standardised. If Zamtel provides a
different charge/status path, adjust `requestZamtel` / `pollZamtel` in
`supabase/functions/mobile-money/index.ts`. Until then, Zamtel can stay in
manual mode; the provider selector still works.

---

## Step 5 — Test

1. **Manual mode on**, no API credentials: make a sale, choose Mobile Money,
   send the request, pay the business number, press **Confirm received**.
   This verifies the POS, invoice and RLS changes.
2. Add credentials and **keep manual mode on**. Press **Test credentials** in
   the provider's section. It calls `action=test` and returns the provider's own
   error (for example Airtel's "Invalid client authentication") without creating
   a payment. Only continue when it reports success.
3. Switch **Manual mode off** in Settings.
4. Make a **1 ZMW** test sale, choose the provider and enter a test number.
   The customer should receive the USSD/STK prompt and approve it with their PIN.
5. Watch the function logs:

```powershell
supabase functions logs mobile-money --tail
```

6. Confirm the payment row:

```sql
select reference, provider, status, provider_reference, manual, created_at
from mobile_money_payments
order by created_at desc
limit 10;
```

If the prompt is approved but the row stays `pushed`, the callback is not
reaching the function. Check the provider portal callback URL, the
`MM_CALLBACK_TOKEN` query value and the function logs. Polling from an open
checkout still updates the row every 3 seconds.

---

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `401 {"error":"Sign in required"}` | The browser called the function with the anon key. Sign out/in; the new `src/lib/mobileMoney.ts` sends the session token. |
| `403 {"error":"Staff access required"}` | `user_profiles.role` is not `admin`, `manager` or `cashier`, or `is_active = false`. |
| `503 Mobile money not configured` | No row in `mobile_money_config`. Create it in Settings. |
| `503 MTN MoMo credentials are not set` | API mode is on but the provider keys are blank. Fill them or turn manual mode back on. |
| `409 This payment reference already exists` | A retry reused the same reference. Start a new checkout; the original payment is still tracked. |
| Airtel works in manual mode but API mode returns an auth error | The client secret is wrong/expired. Airtel's `invalid_client` response means the pair is invalid; generate a new one and use **Test credentials**. |
| **Test credentials** says the action is unknown | The deployed function is older than this code. Run `supabase functions deploy mobile-money`. |
| **Test credentials** says credentials are missing | Save the Settings form first; the test uses the stored row, not unsaved edits. |
| Callback returns 401 | Missing/incorrect `token` query value or MTN HMAC secret. |
| Callback returns `{ "ignored": "amount mismatch" }` | The provider callback amount does not match the stored payment. Investigate before accepting the payment. |
| Payment success but invoice still payment-pending | The cashier closed the tab before the poll/callback landed. The callback fixes the payment row; the invoice remains pending by design and must be reconciled manually. |

---

## Security model (why it is safe now)

- `mobile_money_config` is admin-only; `mobile_money_payments` is read-only to
  staff. No anon policies remain.
- Every staff action requires a valid Supabase access token **and** an active
  staff role. The service-role key never leaves the Edge Function.
- A payment created in API mode can only be marked successful by the provider
  callback or provider polling. `confirm` rejects rows where `manual = false`,
  so a cashier cannot fake an API payment.
- Requests are idempotent by `reference` (unique index), so a retry cannot send
  two prompts for one sale.
- MTN callbacks are HMAC-verified; Airtel/Zamtel callbacks require the shared URL
  token and are re-verified against the provider status API.
