/*
# ZRA Smart Invoice Integration Tables

## Purpose
Stores configuration, products, invoices, and API logs for integrating
any Point of Sale (POS) system with the Zambia Revenue Authority (ZRA)
Smart Invoice system via the VSDC API.

## New Tables

### zra_config
Holds the ZRA API connection settings (API key, base URL, TPIN, branch ID,
device ID, currency). Single-row configuration table.

### zra_products
Local cache of products registered with ZRA Smart Invoice. Each product
has a PLU (Price Lookup Code), name, type, VAT category, selling price,
commodity/department code, and country of origin.

### zra_invoices
Stores invoices created through the integration, including the ZRA
response data (receipt number, internal data, receipt signature, SDC ID,
merchant number, QR/mark data) needed for fiscal compliance.

### zra_api_logs
Full audit trail of every API call made to the ZRA VSDC API — request
payload, response payload, HTTP status, result code, and timestamps.

## Security
- RLS enabled on all tables.
- Single-tenant (no sign-in) app: policies allow anon + authenticated
  CRUD on all tables since the data is intentionally shared across the
  POS integration.
*/

-- ============================================================
-- zra_config
-- ============================================================
CREATE TABLE IF NOT EXISTS zra_config (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  api_key text NOT NULL DEFAULT '',
  base_url text NOT NULL DEFAULT 'https://zra.abc.co.zm/smartinv',
  tpin text NOT NULL DEFAULT '',
  branch_id text NOT NULL DEFAULT '00',
  device_id text NOT NULL DEFAULT '',
  merchant_no text NOT NULL DEFAULT '',
  currency text NOT NULL DEFAULT 'ZMW',
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE zra_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_zra_config" ON zra_config;
CREATE POLICY "anon_select_zra_config" ON zra_config FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon_insert_zra_config" ON zra_config;
CREATE POLICY "anon_insert_zra_config" ON zra_config FOR INSERT
  TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "anon_update_zra_config" ON zra_config;
CREATE POLICY "anon_update_zra_config" ON zra_config FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "anon_delete_zra_config" ON zra_config;
CREATE POLICY "anon_delete_zra_config" ON zra_config FOR DELETE
  TO anon, authenticated USING (true);

-- ============================================================
-- zra_products
-- ============================================================
CREATE TABLE IF NOT EXISTS zra_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  localid text,
  plu text NOT NULL UNIQUE,
  name text NOT NULL,
  type text NOT NULL DEFAULT 'singleItem',
  vat_cat text NOT NULL DEFAULT 'STANDARD_RATED',
  selling_incl numeric(22,2) NOT NULL DEFAULT 0,
  department text,
  country_of_origin text NOT NULL DEFAULT 'ZM',
  archive boolean NOT NULL DEFAULT false,
  zra_registered boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE zra_products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_zra_products" ON zra_products;
CREATE POLICY "anon_select_zra_products" ON zra_products FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon_insert_zra_products" ON zra_products;
CREATE POLICY "anon_insert_zra_products" ON zra_products FOR INSERT
  TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "anon_update_zra_products" ON zra_products;
CREATE POLICY "anon_update_zra_products" ON zra_products FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "anon_delete_zra_products" ON zra_products;
CREATE POLICY "anon_delete_zra_products" ON zra_products FOR DELETE
  TO anon, authenticated USING (true);

-- ============================================================
-- zra_invoices
-- ============================================================
CREATE TABLE IF NOT EXISTS zra_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  localid text NOT NULL,
  audit_number integer,
  invoice_number integer,
  refund boolean NOT NULL DEFAULT false,
  refund_number integer,
  tpin text NOT NULL,
  user_name text NOT NULL DEFAULT 'system',
  lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- ZRA response fields
  rcpt_no integer,
  intrl_data text,
  rcpt_sign text,
  tot_rcpt_no integer,
  vsdc_rcpt_pbct_date text,
  sdc_id text,
  mrc_no text,
  result_code text,
  result_message text,
  processed boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE zra_invoices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_zra_invoices" ON zra_invoices;
CREATE POLICY "anon_select_zra_invoices" ON zra_invoices FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon_insert_zra_invoices" ON zra_invoices;
CREATE POLICY "anon_insert_zra_invoices" ON zra_invoices FOR INSERT
  TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "anon_update_zra_invoices" ON zra_invoices;
CREATE POLICY "anon_update_zra_invoices" ON zra_invoices FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "anon_delete_zra_invoices" ON zra_invoices;
CREATE POLICY "anon_delete_zra_invoices" ON zra_invoices FOR DELETE
  TO anon, authenticated USING (true);

-- ============================================================
-- zra_api_logs
-- ============================================================
CREATE TABLE IF NOT EXISTS zra_api_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  endpoint text NOT NULL,
  method text NOT NULL DEFAULT 'POST',
  request_body jsonb,
  response_body jsonb,
  http_status integer,
  result_code text,
  result_message text,
  processed boolean NOT NULL DEFAULT false,
  duration_ms integer,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE zra_api_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_zra_api_logs" ON zra_api_logs;
CREATE POLICY "anon_select_zra_api_logs" ON zra_api_logs FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon_insert_zra_api_logs" ON zra_api_logs;
CREATE POLICY "anon_insert_zra_api_logs" ON zra_api_logs FOR INSERT
  TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "anon_update_zra_api_logs" ON zra_api_logs;
CREATE POLICY "anon_update_zra_api_logs" ON zra_api_logs FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "anon_delete_zra_api_logs" ON zra_api_logs;
CREATE POLICY "anon_delete_zra_api_logs" ON zra_api_logs FOR DELETE
  TO anon, authenticated USING (true);

-- ============================================================
-- Indexes
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_zra_products_plu ON zra_products(plu);
CREATE INDEX IF NOT EXISTS idx_zra_invoices_created ON zra_invoices(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_zra_api_logs_created ON zra_api_logs(created_at DESC);
