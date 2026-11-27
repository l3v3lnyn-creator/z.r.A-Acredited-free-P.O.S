/*
# Mobile Money integration tables (single-tenant, no auth)

1. New Tables
- `mobile_money_config` — credentials and endpoints for MTN, Airtel, Zamtel
  - `id` (uuid, pk)
  - `mtn_subscription_key` (text) — Ocp-Apim-Subscription-Key for MTN MoMo Collections
  - `mtn_api_user` (text) — X-Reference-Id / api user UUID
  - `mtn_api_key` (text) — generated API key
  - `mtn_target_environment` (text, default 'mtnzambia') — X-Target-Environment
  - `mtn_base_url` (text, default 'https://momodeveloper.mtn.com')
  - `airtel_client_id` (text)
  - `airtel_client_secret` (text)
  - `airtel_base_url` (text, default 'https://openapi.airtel.africa')
  - `airtel_country` (text, default 'ZM')
  - `airtel_currency` (text, default 'ZMW')
  - `zamtel_api_key` (text) — X-Authorization token
  - `zamtel_base_url` (text, default 'https://api.zamtel.co.zm')
  - `zamtel_merchant_code` (text) — merchant/shortcode identifier
  - `callback_url` (text) — public URL the providers should POST status callbacks to
  - `environment` (text, default 'production') — sandbox | production
  - `created_at`, `updated_at` (timestamptz)
- `mobile_money_payments` — one record per mobile-money request initiated
  - `id` (uuid, pk)
  - `provider` (text) — mtn | airtel | zamtel
  - `msisdn` (text, not null) — customer phone number in international format (260…)
  - `amount` (numeric(12,2), not null)
  - `currency` (text, default 'ZMW')
  - `reference` (text, not null) — our internal payment reference
  - `provider_reference` (text) — id returned by the provider (X-Reference-Id / transaction id)
  - `status` (text, default 'pending') — pending | pushed | success | failed | cancelled | timedout
  - `status_message` (text) — provider status description
  - `sale_id` (uuid, nullable) — link to zra_invoices.id if this payment is for a sale
  - `provider_response` (jsonb) — last raw response from the provider
  - `created_at`, `updated_at` (timestamptz)

2. Security
- RLS enabled on both tables.
- Single-tenant (no sign-in): anon + authenticated full CRUD — data is intentionally shared.
- `USING (true)` is intentional and documented.

3. Notes
- Tokens (MTN bearer, Airtel OAuth) are NOT stored in the DB; the edge function fetches
  them on demand and caches in memory only for the request lifetime. For multi-instance
  safety, token expiry is short (MTN 1h, Airtel 1h) and re-fetched when needed.
- `provider_reference` is the idempotency key sent to the provider so retries are safe.
*/

CREATE TABLE IF NOT EXISTS mobile_money_config (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mtn_subscription_key text NOT NULL DEFAULT '',
  mtn_api_user text NOT NULL DEFAULT '',
  mtn_api_key text NOT NULL DEFAULT '',
  mtn_target_environment text NOT NULL DEFAULT 'mtnzambia',
  mtn_base_url text NOT NULL DEFAULT 'https://momodeveloper.mtn.com',
  airtel_client_id text NOT NULL DEFAULT '',
  airtel_client_secret text NOT NULL DEFAULT '',
  airtel_base_url text NOT NULL DEFAULT 'https://openapi.airtel.africa',
  airtel_country text NOT NULL DEFAULT 'ZM',
  airtel_currency text NOT NULL DEFAULT 'ZMW',
  zamtel_api_key text NOT NULL DEFAULT '',
  zamtel_base_url text NOT NULL DEFAULT 'https://api.zamtel.co.zm',
  zamtel_merchant_code text NOT NULL DEFAULT '',
  callback_url text NOT NULL DEFAULT '',
  environment text NOT NULL DEFAULT 'production',
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mobile_money_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  msisdn text NOT NULL,
  amount numeric(12,2) NOT NULL,
  currency text NOT NULL DEFAULT 'ZMW',
  reference text NOT NULL,
  provider_reference text,
  status text NOT NULL DEFAULT 'pending',
  status_message text,
  sale_id uuid,
  provider_response jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mm_payments_reference ON mobile_money_payments(reference);
CREATE INDEX IF NOT EXISTS idx_mm_payments_status ON mobile_money_payments(status);
CREATE INDEX IF NOT EXISTS idx_mm_payments_created ON mobile_money_payments(created_at DESC);

ALTER TABLE mobile_money_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE mobile_money_payments ENABLE ROW LEVEL SECURITY;

-- mobile_money_config policies
DROP POLICY IF EXISTS "anon_select_mm_config" ON mobile_money_config;
CREATE POLICY "anon_select_mm_config" ON mobile_money_config FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_mm_config" ON mobile_money_config;
CREATE POLICY "anon_insert_mm_config" ON mobile_money_config FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_mm_config" ON mobile_money_config;
CREATE POLICY "anon_update_mm_config" ON mobile_money_config FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_mm_config" ON mobile_money_config;
CREATE POLICY "anon_delete_mm_config" ON mobile_money_config FOR DELETE TO anon, authenticated USING (true);

-- mobile_money_payments policies
DROP POLICY IF EXISTS "anon_select_mm_payments" ON mobile_money_payments;
CREATE POLICY "anon_select_mm_payments" ON mobile_money_payments FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_mm_payments" ON mobile_money_payments;
CREATE POLICY "anon_insert_mm_payments" ON mobile_money_payments FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_mm_payments" ON mobile_money_payments;
CREATE POLICY "anon_update_mm_payments" ON mobile_money_payments FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_mm_payments" ON mobile_money_payments;
CREATE POLICY "anon_delete_mm_payments" ON mobile_money_payments FOR DELETE TO anon, authenticated USING (true);