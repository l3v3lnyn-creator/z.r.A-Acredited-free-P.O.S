-- ===== 20260714064052_create_zra_integration_tables.sql =====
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

-- ===== 20260714103927_update_zra_tables_for_vsdc.sql =====
/*
# Update ZRA tables for VSDC API compatibility

## Purpose
The fabricverse/smart-invoice-api uses the raw ZRA VSDC API which has a different
data model than the initial Chrilan-based schema. This migration adds VSDC-specific
columns to the existing tables without dropping any existing data.

## Changes

### zra_config
- Added `vsdc_serial` (text) - VSDC device serial number
- Added `environment` (text) - 'production' or 'sandbox'
- Added `timeout` (integer) - request timeout in seconds

### zra_products
- Added `item_cd` (text) - VSDC item code (unique per item)
- Added `item_cls_cd` (text) - VSDC item class code
- Added `item_ty_cd` (text) - VSDC item type code (1=raw, 2=finished, 3=service)
- Added `pkg_unit_cd` (text) - VSDC package unit code
- Added `qty_unit_cd` (text) - VSDC quantity unit code
- Added `tax_ty_cd` (text) - VSDC tax type code
- Added `bcd` (text) - barcode
- Added `item_expr_dt` (text) - expiry date
- Added `use_yn` (text) - use yes/no flag

### zra_invoices
- Added `invc_no` (text) - VSDC invoice number
- Added `tot_item_cnt` (integer) - total item count
- Added `tot_taxbl_amt` (numeric) - total taxable amount
- Added `tot_tax_amt` (numeric) - total tax amount
- Added `tot_amt` (numeric) - total amount
- Added `sales_lines` (jsonb) - VSDC sales line items
- Added `result_dt` (text) - VSDC result date
- Added `sales_type` (text) - sales type code

## Security
- No RLS changes (existing policies cover new columns automatically)
*/

-- zra_config additions
ALTER TABLE zra_config ADD COLUMN IF NOT EXISTS vsdc_serial text NOT NULL DEFAULT '';
ALTER TABLE zra_config ADD COLUMN IF NOT EXISTS environment text NOT NULL DEFAULT 'production';
ALTER TABLE zra_config ADD COLUMN IF NOT EXISTS timeout integer NOT NULL DEFAULT 30;

-- zra_products additions (VSDC item model)
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS item_cd text;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS item_cls_cd text;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS item_ty_cd text NOT NULL DEFAULT '2';
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS pkg_unit_cd text NOT NULL DEFAULT 'NT';
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS qty_unit_cd text NOT NULL DEFAULT 'UOS';
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS tax_ty_cd text NOT NULL DEFAULT 'A';
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS bcd text;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS item_expr_dt text;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS use_yn text NOT NULL DEFAULT 'Y';

-- zra_invoices additions (VSDC sales model)
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS invc_no text;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS tot_item_cnt integer;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS tot_taxbl_amt numeric(18,2);
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS tot_tax_amt numeric(18,2);
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS tot_amt numeric(18,2);
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS sales_lines jsonb;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS result_dt text;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS sales_type text NOT NULL DEFAULT 'N';

-- Update default base_url to VSDC standard
ALTER TABLE zra_config ALTER COLUMN base_url SET DEFAULT 'https://vsdc.zra.org.zm';

CREATE INDEX IF NOT EXISTS idx_zra_products_item_cd ON zra_products(item_cd);
CREATE INDEX IF NOT EXISTS idx_zra_invoices_invc_no ON zra_invoices(invc_no);

-- ===== 20260716125829_upgrade_to_digitax_api.sql =====
/*
# Upgrade to DigiTax API - New tables and config columns

## Purpose
Migrate from raw ZRA VSDC API to the DigiTax middleware REST API
(https://api.digitax.tech/zm/v1). DigiTax is a ZRA-certified middleware
provider that handles VSDC communication, retries, and compliance.

## New Tables

### zra_customers
Stores business customers synced with DigiTax. Each customer has a name,
TPIN, phone, email, address, and an LPO (Local Purchase Order) flag.
The `digitax_id` column stores the DigiTax customer ID for API linking.

### zra_suppliers
Stores business suppliers synced with DigiTax. Each supplier has a name,
TPIN, phone, email, and address. The `digitax_id` column stores the
DigiTax supplier ID.

### zra_credit_notes
Stores credit notes (sales returns/refunds) created through DigiTax.
Links to the original sale via `sale_id`. Contains line items, refund
reason code, return date, and DigiTax response data (receipt number,
internal data, receipt signature, SDC ID, status).

### zra_debit_notes
Stores debit notes (additional charges to sales) created through DigiTax.
Same structure as credit notes but for debit adjustments.

### zra_stock_movements
Tracks stock adjustments synced with DigiTax. Each movement records the
item ID, quantity, action (ADD/DEDUCT), movement type code, and the
resulting stock quantity from DigiTax.

### zra_notices
Stores ZRA compliance notices fetched from DigiTax for the business.

## Modified Tables

### zra_config
- Added `digitax_api_key` (text) - DigiTax X-API-Key for authentication
- Added `digitax_base_url` (text) - DigiTax API base URL
- Added `digitax_environment` (text) - 'production' or 'sandbox'

### zra_products
- Added `digitax_id` (text) - DigiTax item ID for API linking
- Added `item_number` (text) - DigiTax-assigned human-readable item number
- Added `item_status` (text) - PENDING/FAILED/COMPLETED status from DigiTax
- Added `stock_quantity` (numeric) - current stock balance from DigiTax
- Added `bar_code` (text) - barcode/UPC
- Added `recommended_retail_price` (numeric) - manufacturer RRP
- Added `ipl_category_code` (text) - Insurance Premium Levy category
- Added `tl_category_code` (text) - Tourism Levy category
- Added `excise_category_code` (text) - Excise duty category
- Added `tot_category_code` (text) - Turn Over Tax category
- Added `insurable` (boolean) - whether item is insurable

### zra_invoices
- Added `digitax_id` (text) - DigiTax sale ID
- Added `sale_number` (text) - DigiTax sale number
- Added `receipt_url` (text) - URL to ZRA receipt portal
- Added `sale_status` (text) - pending/failed/completed from DigiTax
- Added `kind` (text) - NORMAL/LPO/EXPORT sale kind
- Added `customer_id` (text) - DigiTax customer ID
- Added `exchange_rate` (numeric) - for foreign currency sales
- Added `destination_country_code` (text) - for export sales

## Security
- RLS enabled on all new tables with anon+authenticated CRUD policies
  (single-tenant, no-auth app — data is intentionally shared).
- No RLS changes needed for modified tables (existing policies cover
  new columns automatically).
*/

-- ============================================================
-- zra_config additions
-- ============================================================
ALTER TABLE zra_config ADD COLUMN IF NOT EXISTS digitax_api_key text NOT NULL DEFAULT '';
ALTER TABLE zra_config ADD COLUMN IF NOT EXISTS digitax_base_url text NOT NULL DEFAULT 'https://api.digitax.tech/zm/v1';
ALTER TABLE zra_config ADD COLUMN IF NOT EXISTS digitax_environment text NOT NULL DEFAULT 'production';

-- ============================================================
-- zra_products additions (DigiTax item model)
-- ============================================================
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS digitax_id text;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS item_number text;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS item_status text NOT NULL DEFAULT 'PENDING';
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS stock_quantity numeric(18,4) NOT NULL DEFAULT 0;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS bar_code text;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS recommended_retail_price numeric(18,4);
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS ipl_category_code text;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS tl_category_code text;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS excise_category_code text;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS tot_category_code text;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS insurable boolean NOT NULL DEFAULT false;

-- ============================================================
-- zra_invoices additions (DigiTax sale model)
-- ============================================================
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS digitax_id text;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS sale_number text;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS receipt_url text;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS sale_status text NOT NULL DEFAULT 'pending';
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'NORMAL';
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS customer_id text;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS exchange_rate numeric(18,4);
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS destination_country_code text;

-- ============================================================
-- zra_customers
-- ============================================================
CREATE TABLE IF NOT EXISTS zra_customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  digitax_id text UNIQUE,
  customer_name text NOT NULL,
  customer_tpin text,
  email text,
  phone text,
  address text,
  is_lpo boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE zra_customers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_zra_customers" ON zra_customers;
CREATE POLICY "anon_select_zra_customers" ON zra_customers FOR SELECT
  TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_zra_customers" ON zra_customers;
CREATE POLICY "anon_insert_zra_customers" ON zra_customers FOR INSERT
  TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_zra_customers" ON zra_customers;
CREATE POLICY "anon_update_zra_customers" ON zra_customers FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_zra_customers" ON zra_customers;
CREATE POLICY "anon_delete_zra_customers" ON zra_customers FOR DELETE
  TO anon, authenticated USING (true);

-- ============================================================
-- zra_suppliers
-- ============================================================
CREATE TABLE IF NOT EXISTS zra_suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  digitax_id text UNIQUE,
  supplier_name text NOT NULL,
  supplier_tpin text,
  email text,
  phone text,
  address text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE zra_suppliers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_zra_suppliers" ON zra_suppliers;
CREATE POLICY "anon_select_zra_suppliers" ON zra_suppliers FOR SELECT
  TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_zra_suppliers" ON zra_suppliers;
CREATE POLICY "anon_insert_zra_suppliers" ON zra_suppliers FOR INSERT
  TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_zra_suppliers" ON zra_suppliers;
CREATE POLICY "anon_update_zra_suppliers" ON zra_suppliers FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_zra_suppliers" ON zra_suppliers;
CREATE POLICY "anon_delete_zra_suppliers" ON zra_suppliers FOR DELETE
  TO anon, authenticated USING (true);

-- ============================================================
-- zra_credit_notes
-- ============================================================
CREATE TABLE IF NOT EXISTS zra_credit_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  digitax_id text,
  sale_id text NOT NULL,
  trader_invoice_number text NOT NULL,
  return_date date NOT NULL,
  refund_reason_code text NOT NULL DEFAULT '01',
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  receipt_number integer,
  internal_data text,
  receipt_signature text,
  sdc_id text,
  receipt_url text,
  status text NOT NULL DEFAULT 'pending',
  result_code text,
  result_message text,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE zra_credit_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_zra_credit_notes" ON zra_credit_notes;
CREATE POLICY "anon_select_zra_credit_notes" ON zra_credit_notes FOR SELECT
  TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_zra_credit_notes" ON zra_credit_notes;
CREATE POLICY "anon_insert_zra_credit_notes" ON zra_credit_notes FOR INSERT
  TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_zra_credit_notes" ON zra_credit_notes;
CREATE POLICY "anon_update_zra_credit_notes" ON zra_credit_notes FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_zra_credit_notes" ON zra_credit_notes;
CREATE POLICY "anon_delete_zra_credit_notes" ON zra_credit_notes FOR DELETE
  TO anon, authenticated USING (true);

-- ============================================================
-- zra_debit_notes
-- ============================================================
CREATE TABLE IF NOT EXISTS zra_debit_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  digitax_id text,
  sale_id text NOT NULL,
  trader_invoice_number text NOT NULL,
  adjustment_date date NOT NULL,
  reason_code text NOT NULL DEFAULT '01',
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  receipt_number integer,
  internal_data text,
  receipt_signature text,
  sdc_id text,
  receipt_url text,
  status text NOT NULL DEFAULT 'pending',
  result_code text,
  result_message text,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE zra_debit_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_zra_debit_notes" ON zra_debit_notes;
CREATE POLICY "anon_select_zra_debit_notes" ON zra_debit_notes FOR SELECT
  TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_zra_debit_notes" ON zra_debit_notes;
CREATE POLICY "anon_insert_zra_debit_notes" ON zra_debit_notes FOR INSERT
  TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_zra_debit_notes" ON zra_debit_notes;
CREATE POLICY "anon_update_zra_debit_notes" ON zra_debit_notes FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_zra_debit_notes" ON zra_debit_notes;
CREATE POLICY "anon_delete_zra_debit_notes" ON zra_debit_notes FOR DELETE
  TO anon, authenticated USING (true);

-- ============================================================
-- zra_stock_movements
-- ============================================================
CREATE TABLE IF NOT EXISTS zra_stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id text NOT NULL,
  item_code text,
  quantity numeric(18,4) NOT NULL,
  action text NOT NULL DEFAULT 'ADD',
  movement_type text NOT NULL DEFAULT '01',
  resulting_stock numeric(18,4),
  status text NOT NULL DEFAULT 'pending',
  result_message text,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE zra_stock_movements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_zra_stock_movements" ON zra_stock_movements;
CREATE POLICY "anon_select_zra_stock_movements" ON zra_stock_movements FOR SELECT
  TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_zra_stock_movements" ON zra_stock_movements;
CREATE POLICY "anon_insert_zra_stock_movements" ON zra_stock_movements FOR INSERT
  TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_zra_stock_movements" ON zra_stock_movements;
CREATE POLICY "anon_update_zra_stock_movements" ON zra_stock_movements FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_zra_stock_movements" ON zra_stock_movements;
CREATE POLICY "anon_delete_zra_stock_movements" ON zra_stock_movements FOR DELETE
  TO anon, authenticated USING (true);

-- ============================================================
-- zra_notices
-- ============================================================
CREATE TABLE IF NOT EXISTS zra_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  digitax_id text,
  notice_type text,
  title text,
  description text,
  severity text,
  issue_date date,
  due_date date,
  status text NOT NULL DEFAULT 'unread',
  raw_data jsonb,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE zra_notices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_zra_notices" ON zra_notices;
CREATE POLICY "anon_select_zra_notices" ON zra_notices FOR SELECT
  TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_zra_notices" ON zra_notices;
CREATE POLICY "anon_insert_zra_notices" ON zra_notices FOR INSERT
  TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_zra_notices" ON zra_notices;
CREATE POLICY "anon_update_zra_notices" ON zra_notices FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_zra_notices" ON zra_notices;
CREATE POLICY "anon_delete_zra_notices" ON zra_notices FOR DELETE
  TO anon, authenticated USING (true);

-- ============================================================
-- Indexes
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_zra_customers_digitax_id ON zra_customers(digitax_id);
CREATE INDEX IF NOT EXISTS idx_zra_suppliers_digitax_id ON zra_suppliers(digitax_id);
CREATE INDEX IF NOT EXISTS idx_zra_credit_notes_sale_id ON zra_credit_notes(sale_id);
CREATE INDEX IF NOT EXISTS idx_zra_debit_notes_sale_id ON zra_debit_notes(sale_id);
CREATE INDEX IF NOT EXISTS idx_zra_stock_movements_item_id ON zra_stock_movements(item_id);
CREATE INDEX IF NOT EXISTS idx_zra_notices_created ON zra_notices(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_zra_products_digitax_id ON zra_products(digitax_id);
CREATE INDEX IF NOT EXISTS idx_zra_invoices_digitax_id ON zra_invoices(digitax_id);

-- ===== 20260720124016_create_mobile_money_tables.sql =====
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

-- ===== 20260724091031_add_advanced_inventory_management.sql =====
/*
# Advanced Inventory Management

1. Overview
This migration adds advanced inventory management capabilities to the existing
retail POS system. It introduces reorder points and min/max stock levels on
products, multi-location stock tracking, supplier purchase orders with
receiving, and structured stock adjustments with reason codes.

2. New columns on zra_products (all nullable, additive — no data loss)
- `reorder_point` (numeric, default 10): the stock level at which a product
  should be reordered. When stock falls to or below this value the product
  appears in the low-stock alert list.
- `min_stock` (numeric, default 0): the minimum acceptable stock level.
  Stock below this value is flagged as critical / out-of-stock risk.
- `max_stock` (numeric, default 0): the maximum desired stock level. Used for
  overstock detection and to suggest order quantities.
- `cost_price` (numeric, default 0): the wholesale/unit cost used for stock
  valuation (inventory on hand value = cost_price * stock_quantity).
- `last_count_date` (timestamptz, nullable): the date of the last physical
  stock count for this product, for audit purposes.

3. New Tables
- `inventory_locations`: physical or logical storage locations (e.g. Main
  Store, Back Room, Warehouse). Each location has a name, code, and active flag.
- `stock_levels`: per-product, per-location quantity tracking. This is the
  authoritative multi-location stock ledger. A view or app logic aggregates
  these to compare against zra_products.stock_quantity.
- `purchase_orders`: supplier purchase orders with status tracking
  (draft, sent, partially_received, received, cancelled).
- `purchase_order_items`: line items on a purchase order (product, qty
  ordered, qty received, unit cost).
- `stock_adjustments`: structured stock adjustment records with reason codes,
  replacing ad-hoc movement logging for internal adjustments. Each adjustment
  records the product, location, quantity change (positive or negative),
  reason, and resulting stock.

4. Security
- RLS enabled on all new tables.
- Policies use `TO anon, authenticated` with `USING (true)` / `WITH CHECK (true)`
  because this is a single-tenant app with no sign-in screen (matching the
  existing pattern on zra_products, zra_stock_movements, and zra_suppliers).
- 4 separate policies per table (SELECT, INSERT, UPDATE, DELETE).

5. Important Notes
- All new columns on zra_products are additive and nullable-with-defaults so
  existing rows and application code continue to work unchanged.
- stock_levels has a unique constraint on (product_id, location_id) to prevent
  duplicate per-location quantity rows.
- purchase_order_items has a unique constraint on (purchase_order_id, product_id).
- Indexes added on frequently-filtered foreign keys.
*/

-- 2. Add columns to zra_products
ALTER TABLE zra_products
  ADD COLUMN IF NOT EXISTS reorder_point numeric NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS min_stock numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_stock numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cost_price numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_count_date timestamptz;

-- 3. inventory_locations
CREATE TABLE IF NOT EXISTS inventory_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  code text NOT NULL,
  address text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE inventory_locations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_select_inventory_locations" ON inventory_locations;
CREATE POLICY "anon_select_inventory_locations" ON inventory_locations FOR SELECT
  TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_inventory_locations" ON inventory_locations;
CREATE POLICY "anon_insert_inventory_locations" ON inventory_locations FOR INSERT
  TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_inventory_locations" ON inventory_locations;
CREATE POLICY "anon_update_inventory_locations" ON inventory_locations FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_inventory_locations" ON inventory_locations;
CREATE POLICY "anon_delete_inventory_locations" ON inventory_locations FOR DELETE
  TO anon, authenticated USING (true);
CREATE UNIQUE INDEX IF NOT EXISTS inventory_locations_code_key ON inventory_locations (code);

-- 4. stock_levels
CREATE TABLE IF NOT EXISTS stock_levels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES zra_products(id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES inventory_locations(id) ON DELETE CASCADE,
  quantity numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE stock_levels ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_select_stock_levels" ON stock_levels;
CREATE POLICY "anon_select_stock_levels" ON stock_levels FOR SELECT
  TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_stock_levels" ON stock_levels;
CREATE POLICY "anon_insert_stock_levels" ON stock_levels FOR INSERT
  TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_stock_levels" ON stock_levels;
CREATE POLICY "anon_update_stock_levels" ON stock_levels FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_stock_levels" ON stock_levels;
CREATE POLICY "anon_delete_stock_levels" ON stock_levels FOR DELETE
  TO anon, authenticated USING (true);
CREATE UNIQUE INDEX IF NOT EXISTS stock_levels_product_location_key ON stock_levels (product_id, location_id);
CREATE INDEX IF NOT EXISTS stock_levels_product_id_idx ON stock_levels (product_id);
CREATE INDEX IF NOT EXISTS stock_levels_location_id_idx ON stock_levels (location_id);

-- 5. purchase_orders
CREATE TABLE IF NOT EXISTS purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_number text NOT NULL,
  supplier_id uuid REFERENCES zra_suppliers(id) ON DELETE SET NULL,
  location_id uuid REFERENCES inventory_locations(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'draft',
  total numeric NOT NULL DEFAULT 0,
  notes text,
  expected_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_select_purchase_orders" ON purchase_orders;
CREATE POLICY "anon_select_purchase_orders" ON purchase_orders FOR SELECT
  TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_purchase_orders" ON purchase_orders;
CREATE POLICY "anon_insert_purchase_orders" ON purchase_orders FOR INSERT
  TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_purchase_orders" ON purchase_orders;
CREATE POLICY "anon_update_purchase_orders" ON purchase_orders FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_purchase_orders" ON purchase_orders;
CREATE POLICY "anon_delete_purchase_orders" ON purchase_orders FOR DELETE
  TO anon, authenticated USING (true);
CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_po_number_key ON purchase_orders (po_number);
CREATE INDEX IF NOT EXISTS purchase_orders_supplier_id_idx ON purchase_orders (supplier_id);
CREATE INDEX IF NOT EXISTS purchase_orders_status_idx ON purchase_orders (status);

-- 6. purchase_order_items
CREATE TABLE IF NOT EXISTS purchase_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES zra_products(id) ON DELETE CASCADE,
  quantity_ordered numeric NOT NULL DEFAULT 0,
  quantity_received numeric NOT NULL DEFAULT 0,
  unit_cost numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE purchase_order_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_select_purchase_order_items" ON purchase_order_items;
CREATE POLICY "anon_select_purchase_order_items" ON purchase_order_items FOR SELECT
  TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_purchase_order_items" ON purchase_order_items;
CREATE POLICY "anon_insert_purchase_order_items" ON purchase_order_items FOR INSERT
  TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_purchase_order_items" ON purchase_order_items;
CREATE POLICY "anon_update_purchase_order_items" ON purchase_order_items FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_purchase_order_items" ON purchase_order_items;
CREATE POLICY "anon_delete_purchase_order_items" ON purchase_order_items FOR DELETE
  TO anon, authenticated USING (true);
CREATE UNIQUE INDEX IF NOT EXISTS purchase_order_items_po_product_key ON purchase_order_items (purchase_order_id, product_id);
CREATE INDEX IF NOT EXISTS purchase_order_items_po_id_idx ON purchase_order_items (purchase_order_id);

-- 7. stock_adjustments
CREATE TABLE IF NOT EXISTS stock_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES zra_products(id) ON DELETE CASCADE,
  location_id uuid REFERENCES inventory_locations(id) ON DELETE SET NULL,
  quantity_change numeric NOT NULL,
  resulting_quantity numeric,
  reason_code text NOT NULL,
  notes text,
  reference text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE stock_adjustments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_select_stock_adjustments" ON stock_adjustments;
CREATE POLICY "anon_select_stock_adjustments" ON stock_adjustments FOR SELECT
  TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_stock_adjustments" ON stock_adjustments;
CREATE POLICY "anon_insert_stock_adjustments" ON stock_adjustments FOR INSERT
  TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_stock_adjustments" ON stock_adjustments;
CREATE POLICY "anon_update_stock_adjustments" ON stock_adjustments FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_stock_adjustments" ON stock_adjustments;
CREATE POLICY "anon_delete_stock_adjustments" ON stock_adjustments FOR DELETE
  TO anon, authenticated USING (true);
CREATE INDEX IF NOT EXISTS stock_adjustments_product_id_idx ON stock_adjustments (product_id);
CREATE INDEX IF NOT EXISTS stock_adjustments_location_id_idx ON stock_adjustments (location_id);
CREATE INDEX IF NOT EXISTS stock_adjustments_created_at_idx ON stock_adjustments (created_at DESC);

-- ===== 20260724100739_create_user_management_tables.sql =====
/*
# User management with role-based access control

## Purpose
Adds a `user_profiles` table that links to Supabase `auth.users` and stores a
role (`admin`, `manager`, `cashier`, `viewer`) plus a display name and active
flag. This enables the POS app to have multiple users with individual
passwords and different privileges.

## New Tables
- `user_profiles`
  - `id` (uuid, primary key, references `auth.users.id` ON DELETE CASCADE)
  - `email` (text, unique, not null) — mirrors auth.users email for easy listing
  - `full_name` (text, not null) — display name shown in the UI
  - `role` (text, not null, default 'cashier') — one of: admin, manager, cashier, viewer
  - `is_active` (boolean, default true) — allows deactivating users without deleting
  - `created_at` (timestamptz, default now())
  - `updated_at` (timestamptz, default now())

## Security
- RLS enabled on `user_profiles`.
- Any authenticated user can SELECT (they need to see who's who for display purposes).
- Only admin role can INSERT, UPDATE, DELETE (managing users is an admin-only function).
- Role is checked via a subquery: `EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')`.

## Important Notes
1. The first admin user must be created via the bootstrap edge function
   (`user-management`) which uses the service-role key to bypass RLS.
2. After the first admin exists, that admin can manage all subsequent users
   through the same edge function.
3. `is_active = false` users still exist in auth.users but the frontend
   should deny them login.
*/

CREATE TABLE IF NOT EXISTS user_profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text UNIQUE NOT NULL,
  full_name text NOT NULL,
  role text NOT NULL DEFAULT 'cashier' CHECK (role IN ('admin','manager','cashier','viewer')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;

-- Any authenticated user can read the user list
DROP POLICY IF EXISTS "read_all_user_profiles" ON user_profiles;
CREATE POLICY "read_all_user_profiles"
  ON user_profiles FOR SELECT
  TO authenticated USING (true);

-- Only admins can insert new user profiles
DROP POLICY IF EXISTS "admin_insert_user_profiles" ON user_profiles;
CREATE POLICY "admin_insert_user_profiles"
  ON user_profiles FOR INSERT
  TO authenticated WITH CHECK (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

-- Only admins can update user profiles
DROP POLICY IF EXISTS "admin_update_user_profiles" ON user_profiles;
CREATE POLICY "admin_update_user_profiles"
  ON user_profiles FOR UPDATE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

-- Only admins can delete user profiles
DROP POLICY IF EXISTS "admin_delete_user_profiles" ON user_profiles;
CREATE POLICY "admin_delete_user_profiles"
  ON user_profiles FOR DELETE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

-- Index for fast role lookups
CREATE INDEX IF NOT EXISTS idx_user_profiles_role ON user_profiles(role);

-- ===== 20260724113119_add_compliance_retry_columns.sql =====
-- Add retry tracking columns to zra_invoices for compliance retry queue
ALTER TABLE zra_invoices
  ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_retry_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS next_retry_at timestamp with time zone;

-- Add digitax_id and sync status to zra_customers for SIS registration tracking
ALTER TABLE zra_customers
  ADD COLUMN IF NOT EXISTS sync_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS last_sync_error text,
  ADD COLUMN IF NOT EXISTS synced_at timestamp with time zone;

-- Index for finding pending/failed invoices that need retry
CREATE INDEX IF NOT EXISTS idx_zra_invoices_retry
  ON zra_invoices (sale_status, next_retry_at)
  WHERE sale_status IN ('failed', 'pending');

-- Index for finding customers not yet synced to SIS
CREATE INDEX IF NOT EXISTS idx_zra_customers_sync
  ON zra_customers (sync_status)
  WHERE sync_status = 'pending';

-- ===== 20260724114151_add_refund_and_stock_movement_tables.sql =====
-- Add columns for refund tracking on zra_invoices
ALTER TABLE zra_invoices
  ADD COLUMN IF NOT EXISTS refund_reason text,
  ADD COLUMN IF NOT EXISTS original_invoice_id uuid REFERENCES zra_invoices(id);

-- Create zra_stock_movements table for tracking stock movements reported to ZRA
CREATE TABLE IF NOT EXISTS zra_stock_movements (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  item_id text NOT NULL,
  item_code text,
  quantity numeric NOT NULL,
  action text NOT NULL DEFAULT 'ADD',
  movement_type text NOT NULL DEFAULT '01',
  resulting_stock numeric,
  status text NOT NULL DEFAULT 'pending',
  result_message text,
  reported_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now()
);

ALTER TABLE zra_stock_movements ENABLE ROW LEVEL SECURITY;

CREATE POLICY "select_own_stock_movements" ON zra_stock_movements FOR SELECT
  TO authenticated USING (true);
CREATE POLICY "insert_own_stock_movements" ON zra_stock_movements FOR INSERT
  TO authenticated WITH CHECK (true);
CREATE POLICY "update_own_stock_movements" ON zra_stock_movements FOR UPDATE
  TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "delete_own_stock_movements" ON zra_stock_movements FOR DELETE
  TO authenticated USING (true);

CREATE INDEX IF NOT EXISTS idx_zra_stock_movements_status ON zra_stock_movements (status);

-- ===== 20260724123010_add_product_image_url.sql =====
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS image_url text;

-- ===== 20260724123018_product_images_storage_policies.sql =====
CREATE POLICY "read_product_images" ON storage.objects FOR SELECT
  TO anon, authenticated USING (bucket_id = 'product-images');

CREATE POLICY "upload_product_images" ON storage.objects FOR INSERT
  TO authenticated WITH CHECK (bucket_id = 'product-images');

CREATE POLICY "update_product_images" ON storage.objects FOR UPDATE
  TO authenticated USING (bucket_id = 'product-images') WITH CHECK (bucket_id = 'product-images');

CREATE POLICY "delete_product_images" ON storage.objects FOR DELETE
  TO authenticated USING (bucket_id = 'product-images');

-- ===== 20260724124625_add_location_id_to_zra_invoices.sql =====
/*
# Add location_id to zra_invoices

1. Changes
- Adds `location_id` column (uuid, nullable) to `zra_invoices`.
- Adds a foreign key from `zra_invoices.location_id` to `inventory_locations.id` with ON DELETE SET NULL.
- Adds an index on `location_id` for efficient filtering.
2. Notes
- Nullable so existing sales are unaffected (they simply have no location).
- New sales will be stamped with the active location from the POS header switcher.
*/

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'zra_invoices' AND column_name = 'location_id'
  ) THEN
    ALTER TABLE zra_invoices ADD COLUMN location_id uuid REFERENCES inventory_locations(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_zra_invoices_location_id ON zra_invoices(location_id);

-- ===== 20260724130152_backfill_stock_levels_from_products.sql =====
/*
# Backfill stock_levels from zra_products.stock_quantity

1. Purpose
- Many products have a `stock_quantity` on `zra_products` but no matching row in `stock_levels`.
- This creates `stock_levels` rows for the default location ("Long Acres mall") so the Register and Inventory screens agree.
2. Notes
- Idempotent: only inserts rows for (product_id, location_id) pairs that don't already exist.
- Uses the first active inventory location as the default.
- Does not modify existing stock_levels rows or zra_products.
*/

INSERT INTO stock_levels (product_id, location_id, quantity)
SELECT p.id, l.id, p.stock_quantity
FROM zra_products p
CROSS JOIN (SELECT id FROM inventory_locations WHERE is_active = true ORDER BY name LIMIT 1) l
WHERE p.archive = false
  AND p.stock_quantity IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM stock_levels sl
    WHERE sl.product_id = p.id AND sl.location_id = l.id
  );

-- ===== 20260725064315_add_company_printer_other_settings.sql =====
/*
# Company, Printer, and Other settings

## Purpose
Adds three single-row configuration tables so the POS can store company
profile details (name, address, TIN, contact), receipt printer settings
(connection type, paper width, footer text), and miscellaneous/other
operational settings (currency symbol, tax-inclusive pricing, receipt header).
These power new sections on the Settings screen.

## New Tables
- `company_settings`
  - `id` (uuid, primary key)
  - `company_name` (text, default '') — legal trading name shown on receipts
  - `address` (text, default '') — physical address
  - `city` (text, default '') — city
  - `country` (text, default 'Zambia')
  - `tin` (text, default '') — tax identification number
  - `phone` (text, default '') — contact phone
  - `email` (text, default '') — contact email
  - `logo_url` (text, nullable) — optional company logo URL
  - `created_at`, `updated_at` (timestamptz)
- `printer_settings`
  - `id` (uuid, primary key)
  - `connection_type` (text, default 'usb') — usb | network | bluetooth | none
  - `printer_name` (text, default '') — printer/model identifier
  - `paper_width` (int, default 80) — mm, 58 or 80
  - `ip_address` (text, default '') — for network printers
  - `port` (int, default 9100) — network port
  - `copies` (int, default 1) — receipt copies to print
  - `footer_text` (text, default '') — printed at bottom of receipt
  - `auto_print` (boolean, default false) — print automatically after sale
  - `created_at`, `updated_at` (timestamptz)
- `other_settings`
  - `id` (uuid, primary key)
  - `currency_code` (text, default 'ZMW')
  - `currency_symbol` (text, default 'K')
  - `tax_inclusive` (boolean, default true) — prices include tax
  - `receipt_header` (text, default '') — extra header line on receipts
  - `low_stock_alerts` (boolean, default true) — show low-stock notifications
  - `created_at`, `updated_at` (timestamptz)

## Security
- RLS enabled on all three tables.
- Any authenticated user can SELECT (settings display in the UI).
- Only admin role can INSERT, UPDATE, DELETE (managing settings is admin-only),
  checked via `EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')`.
- 4 separate policies per table (SELECT, INSERT, UPDATE, DELETE).

## Important Notes
1. Each table is designed to hold a single row. The UI creates the row on
   first save if it does not exist.
2. All columns are additive with safe defaults so the app works even before
   a row is created.
3. The Locations section in Settings reads/writes the existing
   `inventory_locations` table — no new table needed for that.
*/

CREATE TABLE IF NOT EXISTS company_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  city text NOT NULL DEFAULT '',
  country text NOT NULL DEFAULT 'Zambia',
  tin text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  logo_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE company_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_company_settings" ON company_settings;
CREATE POLICY "read_company_settings" ON company_settings FOR SELECT
  TO authenticated USING (true);
DROP POLICY IF EXISTS "admin_insert_company_settings" ON company_settings;
CREATE POLICY "admin_insert_company_settings" ON company_settings FOR INSERT
  TO authenticated WITH CHECK (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );
DROP POLICY IF EXISTS "admin_update_company_settings" ON company_settings;
CREATE POLICY "admin_update_company_settings" ON company_settings FOR UPDATE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );
DROP POLICY IF EXISTS "admin_delete_company_settings" ON company_settings;
CREATE POLICY "admin_delete_company_settings" ON company_settings FOR DELETE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

CREATE TABLE IF NOT EXISTS printer_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_type text NOT NULL DEFAULT 'usb',
  printer_name text NOT NULL DEFAULT '',
  paper_width int NOT NULL DEFAULT 80,
  ip_address text NOT NULL DEFAULT '',
  port int NOT NULL DEFAULT 9100,
  copies int NOT NULL DEFAULT 1,
  footer_text text NOT NULL DEFAULT '',
  auto_print boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE printer_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_printer_settings" ON printer_settings;
CREATE POLICY "read_printer_settings" ON printer_settings FOR SELECT
  TO authenticated USING (true);
DROP POLICY IF EXISTS "admin_insert_printer_settings" ON printer_settings;
CREATE POLICY "admin_insert_printer_settings" ON printer_settings FOR INSERT
  TO authenticated WITH CHECK (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );
DROP POLICY IF EXISTS "admin_update_printer_settings" ON printer_settings;
CREATE POLICY "admin_update_printer_settings" ON printer_settings FOR UPDATE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );
DROP POLICY IF EXISTS "admin_delete_printer_settings" ON printer_settings;
CREATE POLICY "admin_delete_printer_settings" ON printer_settings FOR DELETE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

CREATE TABLE IF NOT EXISTS other_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  currency_code text NOT NULL DEFAULT 'ZMW',
  currency_symbol text NOT NULL DEFAULT 'K',
  tax_inclusive boolean NOT NULL DEFAULT true,
  receipt_header text NOT NULL DEFAULT '',
  low_stock_alerts boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE other_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_other_settings" ON other_settings;
CREATE POLICY "read_other_settings" ON other_settings FOR SELECT
  TO authenticated USING (true);
DROP POLICY IF EXISTS "admin_insert_other_settings" ON other_settings;
CREATE POLICY "admin_insert_other_settings" ON other_settings FOR INSERT
  TO authenticated WITH CHECK (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );
DROP POLICY IF EXISTS "admin_update_other_settings" ON other_settings;
CREATE POLICY "admin_update_other_settings" ON other_settings FOR UPDATE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );
DROP POLICY IF EXISTS "admin_delete_other_settings" ON other_settings;
CREATE POLICY "admin_delete_other_settings" ON other_settings FOR DELETE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

-- ===== 20260725065401_add_print_layout_to_printer_settings.sql =====
/*
# Add print layout settings to printer_settings

Adds columns controlling receipt layout: font size, logo display, cashier
name, tax breakdown, barcode/QR, header alignment, line spacing, and margin.
All nullable-with-defaults so existing rows and code keep working.
*/

ALTER TABLE printer_settings
  ADD COLUMN IF NOT EXISTS font_size text NOT NULL DEFAULT 'medium',
  ADD COLUMN IF NOT EXISTS show_logo boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_cashier_name boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_tax_breakdown boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_barcode boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS header_alignment text NOT NULL DEFAULT 'center',
  ADD COLUMN IF NOT EXISTS line_spacing text NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS margin int NOT NULL DEFAULT 0;

-- ===== 20260725065917_add_receipt_display_options_to_printer.sql =====
/*
# Add receipt display options to printer_settings

Adds boolean columns controlling which details appear on the printed receipt.
All default to a sensible value so existing rows and code keep working.
*/

ALTER TABLE printer_settings
  ADD COLUMN IF NOT EXISTS show_company_name boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_company_address boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_company_tin boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_company_phone boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS show_customer_name boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_payment_method boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_change boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_receipt_number boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_datetime boolean NOT NULL DEFAULT true;

-- ===== 20260725070712_create_cash_transactions_table.sql =====
/*
# Cash transactions (pay in, pay out, expenses)

Tracks manual cash movements: pay-in (cash added to till/float),
pay-out (cash removed for non-expense purposes), and expenses
(operational costs like rent, utilities, supplies).

## Table: cash_transactions
- id (uuid PK)
- type (text): 'pay_in' | 'pay_out' | 'expense'
- amount (numeric): positive amount
- category (text): for expenses — e.g. rent, utilities, supplies, transport, other.
  Empty for pay_in/pay_out.
- description (text): reason / note
- reference (text): optional reference number
- location_id (uuid FK): which location this applies to
- created_by (uuid): user who recorded it
- created_at, updated_at (timestamptz)

## Security
- RLS enabled. SELECT for authenticated. INSERT/UPDATE/DELETE for admin+manager
  via user_profiles role check.
*/

CREATE TABLE IF NOT EXISTS cash_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN ('pay_in', 'pay_out', 'expense')),
  amount numeric NOT NULL DEFAULT 0,
  category text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  reference text,
  location_id uuid REFERENCES inventory_locations(id) ON DELETE SET NULL,
  created_by uuid REFERENCES user_profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cash_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_cash_tx" ON cash_transactions;
CREATE POLICY "read_cash_tx" ON cash_transactions FOR SELECT
  TO authenticated USING (true);

DROP POLICY IF EXISTS "mgr_insert_cash_tx" ON cash_transactions;
CREATE POLICY "mgr_insert_cash_tx" ON cash_transactions FOR INSERT
  TO authenticated WITH CHECK (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role IN ('admin', 'manager'))
  );

DROP POLICY IF EXISTS "mgr_update_cash_tx" ON cash_transactions;
CREATE POLICY "mgr_update_cash_tx" ON cash_transactions FOR UPDATE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role IN ('admin', 'manager'))
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role IN ('admin', 'manager'))
  );

DROP POLICY IF EXISTS "mgr_delete_cash_tx" ON cash_transactions;
CREATE POLICY "mgr_delete_cash_tx" ON cash_transactions FOR DELETE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role IN ('admin', 'manager'))
  );

-- ===== 20260801072937_add_sale_details_columns.sql =====
-- Add DigiTax sale detail columns to zra_invoices
-- These store data from the GET /sales/{id} response (DigiTax API)
-- and the constructed ZRA receipt URL for QR code generation
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS serial_number text;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS sales_tax_summary jsonb;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS queue_status text;

-- ===== 20260802110917_add_manual_mobile_money_mode.sql =====
-- Add columns to support manual mobile money mode (no API keys required)
-- business_msisdn: the business's own mobile money phone number (per provider)
-- manual_mode: when true, payments are confirmed manually by the cashier
--   instead of sending a USSD prompt via the provider API

ALTER TABLE mobile_money_config
  ADD COLUMN IF NOT EXISTS mtn_business_msisdn text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS airtel_business_msisdn text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS zamtel_business_msisdn text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS manual_mode boolean NOT NULL DEFAULT true;

-- Add a column to mark when a manual payment was confirmed by the cashier
ALTER TABLE mobile_money_payments
  ADD COLUMN IF NOT EXISTS manual_confirmed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS confirmed_by text,
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;

-- ===== 20260922140501_add_reported_at_to_zra_stock_movements.sql =====
-- The first zra_stock_movements table (migration 20260716125829) was created
-- without a reported_at column. The second migration (20260724114151) used
-- CREATE TABLE IF NOT EXISTS which is a no-op on the existing table, so
-- reported_at was never added. This ALTER adds it.

ALTER TABLE zra_stock_movements
  ADD COLUMN IF NOT EXISTS reported_at timestamp with time zone;

-- ===== 20260922141253_add_bluetooth_and_test_fields_to_printer.sql =====
-- Add Bluetooth device fields to printer_settings for storing paired device info
ALTER TABLE printer_settings
  ADD COLUMN IF NOT EXISTS bluetooth_device_id text,
  ADD COLUMN IF NOT EXISTS bluetooth_device_name text;

-- Add last_tested_at and last_test_result for connection test tracking
ALTER TABLE printer_settings
  ADD COLUMN IF NOT EXISTS last_tested_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS last_test_result text;

-- ===== 20261004063438_add_restaurant_tables_orders.sql =====
/*
# Add Restaurant Tables, Orders, and Order Items

## Purpose
Adds a complete restaurant environment alongside the existing retail POS.
Dining tables can be managed, orders can be opened against tables, items
sent to a kitchen display, and orders settled at the table — reusing the
existing ZRA fiscalisation + mobile money checkout flow.

## New Tables

1. `restaurant_tables` — dining tables with seat counts, sections, and status
   - `id` (uuid PK)
   - `table_number` (text, unique label e.g. "T1", "Patio 3")
   - `seats` (int, default 4)
   - `section` (text, nullable — e.g. "Main", "Patio", "Bar")
   - `status` (text: available | occupied | reserved | cleaning, default available)
   - `is_active` (bool, default true)
   - `location_id` (uuid FK → inventory_locations, nullable)
   - timestamps

2. `restaurant_orders` — open/sent/paid orders tied to a table
   - `id` (uuid PK)
   - `order_number` (text, human-readable e.g. "ORD-001")
   - `table_id` (uuid FK → restaurant_tables, nullable for takeaway)
   - `table_number` (text, denormalised for quick display)
   - `status` (text: open | sent | preparing | ready | served | paid | cancelled)
   - `party_size` (int, default 1)
   - `server_name` (text, nullable)
   - `invoice_id` (uuid FK → zra_invoices, nullable — set when order is fiscalised)
   - `subtotal`, `tax`, `service_charge`, `total` (numeric, default 0)
   - `location_id` (uuid FK → inventory_locations, nullable)
   - timestamps

3. `restaurant_order_items` — individual line items within an order
   - `id` (uuid PK)
   - `order_id` (uuid FK → restaurant_orders, CASCADE on delete)
   - `product_id` (uuid FK → zra_products)
   - `product_name` (text, denormalised)
   - `plu` (text, denormalised)
   - `quantity` (int)
   - `unit_price` (numeric)
   - `line_total` (numeric)
   - `vat_cat` (text)
   - `course` (text: starter | main | dessert | drinks | side | none)
   - `notes` (text, nullable — special instructions to kitchen)
   - `status` (text: pending | preparing | ready | served | cancelled)
   - timestamps

## Modified Tables
- `other_settings`: add `business_mode` column (text, nullable) to persist
  whether the app runs in "retail" or "restaurant" mode.

## Security
- RLS enabled on all three new tables.
- Policies scoped to `authenticated` (the app has a sign-in screen).
- Separate SELECT / INSERT / UPDATE / DELETE policies per table.

## Important Notes
1. Orders reference `zra_invoices` via `invoice_id` — the invoice is created
   when the order is settled, linking the restaurant order to the fiscal receipt.
2. `restaurant_order_items` cascade-deletes with its parent order.
3. The `business_mode` column on `other_settings` is the persisted default;
   the frontend also keeps a localStorage copy for instant switching.
*/

-- Add business_mode to other_settings
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'other_settings' AND column_name = 'business_mode'
  ) THEN
    ALTER TABLE other_settings ADD COLUMN business_mode text DEFAULT 'retail';
  END IF;
END $$;

-- ── restaurant_tables ──
CREATE TABLE IF NOT EXISTS restaurant_tables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_number text NOT NULL,
  seats int NOT NULL DEFAULT 4,
  section text,
  status text NOT NULL DEFAULT 'available'
    CHECK (status IN ('available','occupied','reserved','cleaning')),
  is_active boolean NOT NULL DEFAULT true,
  location_id uuid REFERENCES inventory_locations(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE restaurant_tables ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "auth_select_restaurant_tables" ON restaurant_tables;
CREATE POLICY "auth_select_restaurant_tables"
  ON restaurant_tables FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "auth_insert_restaurant_tables" ON restaurant_tables;
CREATE POLICY "auth_insert_restaurant_tables"
  ON restaurant_tables FOR INSERT TO authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "auth_update_restaurant_tables" ON restaurant_tables;
CREATE POLICY "auth_update_restaurant_tables"
  ON restaurant_tables FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "auth_delete_restaurant_tables" ON restaurant_tables;
CREATE POLICY "auth_delete_restaurant_tables"
  ON restaurant_tables FOR DELETE TO authenticated USING (true);

-- ── restaurant_orders ──
CREATE TABLE IF NOT EXISTS restaurant_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number text NOT NULL,
  table_id uuid REFERENCES restaurant_tables(id) ON DELETE SET NULL,
  table_number text,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','sent','preparing','ready','served','paid','cancelled')),
  party_size int NOT NULL DEFAULT 1,
  server_name text,
  invoice_id uuid REFERENCES zra_invoices(id) ON DELETE SET NULL,
  subtotal numeric NOT NULL DEFAULT 0,
  tax numeric NOT NULL DEFAULT 0,
  service_charge numeric NOT NULL DEFAULT 0,
  total numeric NOT NULL DEFAULT 0,
  location_id uuid REFERENCES inventory_locations(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE restaurant_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "auth_select_restaurant_orders" ON restaurant_orders;
CREATE POLICY "auth_select_restaurant_orders"
  ON restaurant_orders FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "auth_insert_restaurant_orders" ON restaurant_orders;
CREATE POLICY "auth_insert_restaurant_orders"
  ON restaurant_orders FOR INSERT TO authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "auth_update_restaurant_orders" ON restaurant_orders;
CREATE POLICY "auth_update_restaurant_orders"
  ON restaurant_orders FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "auth_delete_restaurant_orders" ON restaurant_orders;
CREATE POLICY "auth_delete_restaurant_orders"
  ON restaurant_orders FOR DELETE TO authenticated USING (true);

-- ── restaurant_order_items ──
CREATE TABLE IF NOT EXISTS restaurant_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES restaurant_orders(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES zra_products(id) ON DELETE RESTRICT,
  product_name text NOT NULL,
  plu text NOT NULL,
  quantity int NOT NULL DEFAULT 1,
  unit_price numeric NOT NULL DEFAULT 0,
  line_total numeric NOT NULL DEFAULT 0,
  vat_cat text NOT NULL DEFAULT 'STANDARD_RATED',
  course text NOT NULL DEFAULT 'none'
    CHECK (course IN ('starter','main','dessert','drinks','side','none')),
  notes text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','preparing','ready','served','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE restaurant_order_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "auth_select_order_items" ON restaurant_order_items;
CREATE POLICY "auth_select_order_items"
  ON restaurant_order_items FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "auth_insert_order_items" ON restaurant_order_items;
CREATE POLICY "auth_insert_order_items"
  ON restaurant_order_items FOR INSERT TO authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "auth_update_order_items" ON restaurant_order_items;
CREATE POLICY "auth_update_order_items"
  ON restaurant_order_items FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "auth_delete_order_items" ON restaurant_order_items;
CREATE POLICY "auth_delete_order_items"
  ON restaurant_order_items FOR DELETE TO authenticated USING (true);

-- Indexes for common queries
CREATE INDEX IF NOT EXISTS idx_restaurant_orders_status ON restaurant_orders(status);
CREATE INDEX IF NOT EXISTS idx_restaurant_orders_table_id ON restaurant_orders(table_id);
CREATE INDEX IF NOT EXISTS idx_restaurant_order_items_order_id ON restaurant_order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_restaurant_tables_status ON restaurant_tables(status);

-- ===== 20261004075006_fix_restaurant_tables_columns.sql =====
/*
# Fix restaurant_tables schema mismatch

## Purpose
The restaurant_tables table was created by an earlier migration with different
column names than the frontend code expects. This adds the missing columns
(`table_number`, `is_active`) and backfills `table_number` from the existing
`name` column so both old and new code work.

## Changes
1. Add `table_number` text column (nullable) to restaurant_tables
2. Backfill `table_number` = `name` for all existing rows
3. Add `is_active` boolean column defaulting to true
*/

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'restaurant_tables' AND column_name = 'table_number'
  ) THEN
    ALTER TABLE restaurant_tables ADD COLUMN table_number text;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'restaurant_tables' AND column_name = 'name'
  ) THEN
    UPDATE restaurant_tables SET table_number = name WHERE table_number IS NULL AND name IS NOT NULL;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'restaurant_tables' AND column_name = 'is_active'
  ) THEN
    ALTER TABLE restaurant_tables ADD COLUMN is_active boolean NOT NULL DEFAULT true;
  END IF;
END $$;

-- ===== 20261005103108_create_restaurant_menu_tables.sql =====
/*
# Create restaurant menu tables and align schema

1. Creates menu_categories table for grouping menu items.
2. Adds missing columns to the existing menu_items table (plu, vat_cat, bar_code,
   prep_time_mins, default_course, allergens, calories, is_available, location_id,
   zra_product_id, updated_at) and renames cost→cost_price, available→is_available
   via add-new-column + copy approach (no destructive operations).
3. Enables RLS with anon+authenticated CRUD policies.
4. Creates indexes.
*/

-- ── menu_categories ──
CREATE TABLE IF NOT EXISTS menu_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  location_id uuid REFERENCES inventory_locations(id) ON DELETE SET NULL,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE menu_categories ENABLE ROW LEVEL SECURITY;

-- Base table for projects that never had the original Bolt menu_items table.
-- Existing installations keep their table; the ALTER block below adds any
-- missing columns without touching existing data.
CREATE TABLE IF NOT EXISTS menu_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text,
  price numeric NOT NULL DEFAULT 0,
  image_url text,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

DROP POLICY IF EXISTS anon_select_menu_categories ON menu_categories;
CREATE POLICY anon_select_menu_categories ON menu_categories
FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS anon_insert_menu_categories ON menu_categories;
CREATE POLICY anon_insert_menu_categories ON menu_categories
FOR INSERT TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS anon_update_menu_categories ON menu_categories;
CREATE POLICY anon_update_menu_categories ON menu_categories
FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS anon_delete_menu_categories ON menu_categories;
CREATE POLICY anon_delete_menu_categories ON menu_categories
FOR DELETE TO anon, authenticated USING (true);

-- ── menu_items: add missing columns ──
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'description') THEN
    ALTER TABLE menu_items ADD COLUMN description text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'price') THEN
    ALTER TABLE menu_items ADD COLUMN price numeric NOT NULL DEFAULT 0;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'image_url') THEN
    ALTER TABLE menu_items ADD COLUMN image_url text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'sort_order') THEN
    ALTER TABLE menu_items ADD COLUMN sort_order integer NOT NULL DEFAULT 0;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'plu') THEN
    ALTER TABLE menu_items ADD COLUMN plu text NOT NULL DEFAULT '';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'vat_cat') THEN
    ALTER TABLE menu_items ADD COLUMN vat_cat text NOT NULL DEFAULT 'STANDARD_RATED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'bar_code') THEN
    ALTER TABLE menu_items ADD COLUMN bar_code text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'category_id') THEN
    ALTER TABLE menu_items ADD COLUMN category_id uuid REFERENCES menu_categories(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'prep_time_mins') THEN
    ALTER TABLE menu_items ADD COLUMN prep_time_mins integer NOT NULL DEFAULT 0;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'default_course') THEN
    ALTER TABLE menu_items ADD COLUMN default_course text NOT NULL DEFAULT 'none';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'allergens') THEN
    ALTER TABLE menu_items ADD COLUMN allergens text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'calories') THEN
    ALTER TABLE menu_items ADD COLUMN calories integer;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'is_available') THEN
    ALTER TABLE menu_items ADD COLUMN is_available boolean NOT NULL DEFAULT true;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'cost_price') THEN
    ALTER TABLE menu_items ADD COLUMN cost_price numeric NOT NULL DEFAULT 0;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'location_id') THEN
    ALTER TABLE menu_items ADD COLUMN location_id uuid REFERENCES inventory_locations(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'zra_product_id') THEN
    ALTER TABLE menu_items ADD COLUMN zra_product_id uuid REFERENCES zra_products(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'updated_at') THEN
    ALTER TABLE menu_items ADD COLUMN updated_at timestamptz DEFAULT now();
  END IF;
END $$;

-- Copy data from old columns to new ones if they exist
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'available') THEN
    UPDATE menu_items SET is_available = available WHERE is_available IS DISTINCT FROM available;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'cost') THEN
    UPDATE menu_items SET cost_price = cost WHERE cost_price = 0 AND cost IS NOT NULL;
  END IF;
END $$;

ALTER TABLE menu_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS anon_select_menu_items ON menu_items;
CREATE POLICY anon_select_menu_items ON menu_items
FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS anon_insert_menu_items ON menu_items;
CREATE POLICY anon_insert_menu_items ON menu_items
FOR INSERT TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS anon_update_menu_items ON menu_items;
CREATE POLICY anon_update_menu_items ON menu_items
FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS anon_delete_menu_items ON menu_items;
CREATE POLICY anon_delete_menu_items ON menu_items
FOR DELETE TO anon, authenticated USING (true);

CREATE INDEX IF NOT EXISTS idx_menu_items_category_id ON menu_items(category_id);
CREATE INDEX IF NOT EXISTS idx_menu_items_available ON menu_items(is_available);
CREATE INDEX IF NOT EXISTS idx_menu_categories_sort ON menu_categories(sort_order);

-- ===== 20261012182035_fix_menu_fk_and_seed_items.sql =====
-- Step 1: Null out existing category_id values (they point to old `categories` table)
UPDATE menu_items SET category_id = NULL WHERE category_id IS NOT NULL;

-- Step 2: Drop old FK and add new one pointing to menu_categories
ALTER TABLE menu_items DROP CONSTRAINT IF EXISTS menu_items_category_id_fkey;
ALTER TABLE menu_items
  ADD CONSTRAINT menu_items_category_id_fkey
  FOREIGN KEY (category_id) REFERENCES menu_categories(id) ON DELETE SET NULL;

-- Step 3: Insert categories into menu_categories (idempotent)
INSERT INTO menu_categories (name, sort_order, is_active)
SELECT v.name, v.sort_order, v.is_active
FROM (VALUES
  ('Starters', 1, true),
  ('Mains', 2, true),
  ('Burgers', 3, true),
  ('Pizza', 4, true),
  ('Sides', 5, true),
  ('Desserts', 6, true),
  ('Drinks', 7, true),
  ('Hot Beverages', 8, true),
  ('Cold Drinks', 9, true)
) AS v(name, sort_order, is_active)
WHERE NOT EXISTS (
  SELECT 1
  FROM menu_categories c
  WHERE c.name = v.name AND c.location_id IS NULL
);

-- Step 4: Assign existing items to the new menu_categories table
-- The old items had names we can categorize manually
DO $$
DECLARE
  cat_starters uuid; cat_mains uuid; cat_burgers uuid; cat_pizza uuid;
  cat_desserts uuid; cat_drinks uuid;
BEGIN
  SELECT id INTO cat_starters FROM menu_categories WHERE name = 'Starters' LIMIT 1;
  SELECT id INTO cat_mains FROM menu_categories WHERE name = 'Mains' LIMIT 1;
  SELECT id INTO cat_burgers FROM menu_categories WHERE name = 'Burgers' LIMIT 1;
  SELECT id INTO cat_pizza FROM menu_categories WHERE name = 'Pizza' LIMIT 1;
  SELECT id INTO cat_desserts FROM menu_categories WHERE name = 'Desserts' LIMIT 1;
  SELECT id INTO cat_drinks FROM menu_categories WHERE name = 'Drinks' LIMIT 1;

  -- Assign existing items to categories based on their names
  UPDATE menu_items SET category_id = cat_starters WHERE name IN ('Bruschetta', 'Calamari', 'Chicken Wings', 'Spring Rolls') AND category_id IS NULL;
  UPDATE menu_items SET category_id = cat_mains WHERE name IN ('Beef Steak', 'Caesar Salad', 'Chicken Alfredo', 'Fish & Chips', 'Grilled Salmon', 'Lamb Chops') AND category_id IS NULL;
  UPDATE menu_items SET category_id = cat_burgers WHERE name IN ('Chicken Burger', 'Classic Cheeseburger', 'Double Bacon Burger', 'Veggie Burger') AND category_id IS NULL;
  UPDATE menu_items SET category_id = cat_pizza WHERE name IN ('BBQ Chicken', 'Margherita', 'Pepperoni', 'Quattro Formaggi') AND category_id IS NULL;
  UPDATE menu_items SET category_id = cat_desserts WHERE name IN ('Cheesecake', 'Chocolate Cake', 'Ice Cream Sundae', 'Tiramisu') AND category_id IS NULL;
  UPDATE menu_items SET category_id = cat_drinks WHERE name IN ('Coca-Cola', 'Craft Beer', 'Fresh Orange Juice', 'Iced Coffee', 'Red Wine (glass)', 'Sparkling Water') AND category_id IS NULL;
END $$;

-- Step 5: Insert all new menu items
DO $$
DECLARE
  cat_starters uuid; cat_mains uuid; cat_burgers uuid; cat_pizza uuid;
  cat_sides uuid; cat_desserts uuid; cat_drinks uuid;
  cat_hot_bev uuid; cat_cold_drinks uuid;
BEGIN
  SELECT id INTO cat_starters FROM menu_categories WHERE name = 'Starters' LIMIT 1;
  SELECT id INTO cat_mains FROM menu_categories WHERE name = 'Mains' LIMIT 1;
  SELECT id INTO cat_burgers FROM menu_categories WHERE name = 'Burgers' LIMIT 1;
  SELECT id INTO cat_pizza FROM menu_categories WHERE name = 'Pizza' LIMIT 1;
  SELECT id INTO cat_sides FROM menu_categories WHERE name = 'Sides' LIMIT 1;
  SELECT id INTO cat_desserts FROM menu_categories WHERE name = 'Desserts' LIMIT 1;
  SELECT id INTO cat_drinks FROM menu_categories WHERE name = 'Drinks' LIMIT 1;
  SELECT id INTO cat_hot_bev FROM menu_categories WHERE name = 'Hot Beverages' LIMIT 1;
  SELECT id INTO cat_cold_drinks FROM menu_categories WHERE name = 'Cold Drinks' LIMIT 1;

  -- Starters
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_starters, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('Chicken Wings (8 pcs)', 'Crispy fried chicken wings tossed in peri-peri sauce, served with blue cheese dip', 65.00, 28.00, 'STANDARD_RATED', 'ST001', 15, 'starter', 'Gluten, Dairy', 420, true, 9),
    ('Calamari Rings', 'Lightly battered calamari rings fried golden, served with tartar sauce and lemon wedges', 75.00, 35.00, 'STANDARD_RATED', 'ST002', 12, 'starter', 'Gluten', 380, true, 10),
    ('Samoosa (Beef)', 'Traditional triangular pastry filled with spiced minced beef and peas (2 pcs)', 30.00, 10.00, 'STANDARD_RATED', 'ST006', 8, 'starter', 'Gluten', 180, true, 11),
    ('Cream of Mushroom Soup', 'Velvety mushroom cream soup served with warm garlic bread', 55.00, 22.00, 'STANDARD_RATED', 'ST007', 15, 'starter', 'Dairy, Gluten', 240, true, 12),
    ('Prawns Pil-Pil', 'Sizzling prawns in garlic, chili, and herb butter sauce', 95.00, 50.00, 'STANDARD_RATED', 'ST008', 12, 'starter', 'Shellfish, Dairy', 320, true, 13)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);

  -- Mains
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_mains, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('Nshima & Beef Stew', 'Traditional Zambian nshima with rich beef stew and relish', 75.00, 30.00, 'STANDARD_RATED', 'MN003', 15, 'main', 'None', 650, true, 9),
    ('Nshima & Grilled Fish', 'Nshima with whole grilled tilapia and vegetables', 90.00, 40.00, 'STANDARD_RATED', 'MN004', 20, 'main', 'None', 580, true, 10),
    ('Peri-Peri Half Chicken', 'Flame-grilled half chicken basted in peri-peri sauce, with chips and coleslaw', 130.00, 60.00, 'STANDARD_RATED', 'MN005', 25, 'main', 'None', 850, true, 11),
    ('Vegetable Curry', 'Mixed seasonal vegetables in a fragrant curry sauce, served with rice', 85.00, 32.00, 'STANDARD_RATED', 'MN006', 18, 'main', 'None', 480, true, 12),
    ('Chicken Wrap', 'Grilled chicken, lettuce, tomato, avocado, and mayo in a soft tortilla', 85.00, 35.00, 'STANDARD_RATED', 'MN009', 12, 'main', 'Gluten, Egg', 450, true, 13),
    ('Pad Thai Noodles', 'Stir-fried rice noodles with chicken, egg, bean sprouts, peanuts, and lime', 95.00, 38.00, 'STANDARD_RATED', 'MN010', 15, 'main', 'Egg, Peanuts, Soy', 550, true, 14)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);

  -- Burgers
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_burgers, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('Beef Burger Deluxe', '250g beef patty, cheddar, bacon, caramelized onion, lettuce, tomato, brioche bun, with fries', 125.00, 55.00, 'STANDARD_RATED', 'BG001', 18, 'main', 'Gluten, Dairy', 820, true, 4),
    ('Spicy Chicken Burger', 'Crispy fried chicken thigh, jalapenos, pepper jack cheese, chipotle mayo, with fries', 110.00, 48.00, 'STANDARD_RATED', 'BG002', 15, 'main', 'Gluten, Dairy, Egg', 750, true, 5),
    ('Fish Burger', 'Battered hake fillet, tartar sauce, lettuce, and cheese on a soft bun, with fries', 100.00, 42.00, 'STANDARD_RATED', 'BG003', 15, 'main', 'Gluten, Fish, Dairy', 680, true, 6)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);

  -- Pizza
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_pizza, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('Hawaiian Pizza', 'Wood-fired pizza with ham, pineapple, mozzarella, and tomato sauce', 110.00, 45.00, 'STANDARD_RATED', 'PZ004', 15, 'main', 'Gluten, Dairy', 780, true, 4),
    ('Meat Lovers Pizza', 'Wood-fired pizza with pepperoni, beef, bacon, sausage, and extra cheese', 140.00, 60.00, 'STANDARD_RATED', 'PZ005', 15, 'main', 'Gluten, Dairy', 950, true, 5),
    ('Vegetarian Pizza', 'Wood-fired pizza with bell peppers, mushrooms, onions, olives, and mozzarella', 100.00, 40.00, 'STANDARD_RATED', 'PZ006', 15, 'main', 'Gluten, Dairy', 680, true, 6),
    ('Chicken Tikka Pizza', 'Wood-fired pizza with tandoori chicken, red onion, coriander, and mozzarella', 120.00, 50.00, 'STANDARD_RATED', 'PZ007', 15, 'main', 'Gluten, Dairy', 820, true, 7)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);

  -- Sides
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_sides, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('French Fries', 'Golden fried potato chips with sea salt', 35.00, 12.00, 'STANDARD_RATED', 'SD001', 8, 'side', 'None', 340, true, 1),
    ('Sweet Potato Fries', 'Crispy sweet potato fries with chipotle mayo dip', 40.00, 15.00, 'STANDARD_RATED', 'SD002', 8, 'side', 'Egg', 320, true, 2),
    ('Coleslaw', 'Creamy cabbage and carrot coleslaw', 25.00, 8.00, 'STANDARD_RATED', 'SD003', 5, 'side', 'Dairy, Egg', 150, true, 3),
    ('Garlic Bread', 'Toasted baguette with garlic butter and herbs', 30.00, 10.00, 'STANDARD_RATED', 'SD004', 6, 'side', 'Gluten, Dairy', 260, true, 4),
    ('Seasonal Vegetables', 'Steamed seasonal vegetables with herb butter', 30.00, 10.00, 'STANDARD_RATED', 'SD005', 8, 'side', 'Dairy', 120, true, 5),
    ('Onion Rings', 'Crispy battered onion rings with dip', 35.00, 12.00, 'STANDARD_RATED', 'SD006', 8, 'side', 'Gluten', 300, true, 6),
    ('Mixed Green Salad', 'Fresh greens, cherry tomatoes, cucumber, and vinaigrette', 35.00, 12.00, 'STANDARD_RATED', 'SD007', 5, 'side', 'None', 90, true, 7)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);

  -- Desserts
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_desserts, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('Chocolate Brownie', 'Warm chocolate brownie with vanilla ice cream and chocolate sauce', 55.00, 22.00, 'STANDARD_RATED', 'DS001', 10, 'dessert', 'Gluten, Dairy, Egg', 480, true, 4),
    ('Vanilla Ice Cream', 'Two scoops of vanilla bean ice cream with chocolate sauce', 35.00, 12.00, 'STANDARD_RATED', 'DS003', 3, 'dessert', 'Dairy', 280, true, 5),
    ('Fresh Fruit Salad', 'Seasonal fresh fruits with a honey-lime dressing', 40.00, 15.00, 'STANDARD_RATED', 'DS004', 5, 'dessert', 'None', 150, true, 6),
    ('Lemon Cheesecake', 'Creamy lemon cheesecake on a buttery biscuit base', 55.00, 22.00, 'STANDARD_RATED', 'DS005', 5, 'dessert', 'Gluten, Dairy, Egg', 420, true, 7),
    ('Banana Fritters', 'Golden-fried banana fritters with cinnamon sugar', 35.00, 12.00, 'STANDARD_RATED', 'DS006', 8, 'dessert', 'Gluten', 320, true, 8)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);

  -- Hot Beverages
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_hot_bev, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('Americano', 'Double shot of espresso with hot water', 25.00, 8.00, 'STANDARD_RATED', 'HB001', 3, 'drinks', 'None', 10, true, 1),
    ('Cappuccino', 'Espresso with steamed milk and chocolate dusting', 30.00, 10.00, 'STANDARD_RATED', 'HB002', 4, 'drinks', 'Dairy', 120, true, 2),
    ('Latte', 'Espresso with steamed milk and a light foam', 30.00, 10.00, 'STANDARD_RATED', 'HB003', 4, 'drinks', 'Dairy', 150, true, 3),
    ('Hot Chocolate', 'Rich hot chocolate with whipped cream', 35.00, 12.00, 'STANDARD_RATED', 'HB004', 5, 'drinks', 'Dairy', 260, true, 4),
    ('English Breakfast Tea', 'Classic black tea served with milk and sugar', 20.00, 5.00, 'STANDARD_RATED', 'HB005', 3, 'drinks', 'None', 5, true, 5),
    ('Green Tea', 'Refreshing jasmine green tea', 20.00, 5.00, 'STANDARD_RATED', 'HB006', 3, 'drinks', 'None', 5, true, 6),
    ('Cappuccino (Oat Milk)', 'Cappuccino made with oat milk', 35.00, 12.00, 'STANDARD_RATED', 'HB007', 4, 'drinks', 'None', 110, true, 7)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);

  -- Cold Drinks
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_cold_drinks, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('Fanta Orange (330ml)', 'Chilled Fanta Orange can', 18.00, 8.00, 'STANDARD_RATED', 'CD002', 1, 'drinks', 'None', 160, true, 2),
    ('Sprite (330ml)', 'Chilled Sprite can', 18.00, 8.00, 'STANDARD_RATED', 'CD003', 1, 'drinks', 'None', 130, true, 3),
    ('Still Water (500ml)', 'Bottled still water', 12.00, 4.00, 'STANDARD_RATED', 'CD004', 1, 'drinks', 'None', 0, true, 4),
    ('Mango Smoothie', 'Fresh mango blended with yogurt and honey', 35.00, 14.00, 'STANDARD_RATED', 'CD007', 4, 'drinks', 'Dairy', 180, true, 7),
    ('Lemonade', 'Fresh lemonade with mint', 25.00, 8.00, 'STANDARD_RATED', 'CD008', 3, 'drinks', 'None', 120, true, 8),
    ('Castle Lite (330ml)', 'Chilled Castle Lite beer', 25.00, 12.00, 'STANDARD_RATED', 'CD009', 1, 'drinks', 'None', 115, true, 9),
    ('Moscow Mule', 'Vodka, ginger beer, and lime served over ice', 55.00, 25.00, 'STANDARD_RATED', 'CD010', 3, 'drinks', 'None', 180, true, 10),
    ('House White Wine (Glass)', 'House white wine, 175ml glass', 45.00, 20.00, 'STANDARD_RATED', 'CD012', 1, 'drinks', 'Sulphites', 120, true, 12)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);
END $$;

-- ===== 20261023120000_clear_broken_menu_images.sql =====
-- Three menu item images seeded from Pexels now return HTTP 404.
-- Clearing them lets the UI render its built-in placeholder instead of
-- requesting a dead URL (the UI also has an onError fallback for any future
-- dead image, but removing the bad data keeps the console clean).
--
-- Affected items: Chocolate Cake, Chicken Wings, Spring Rolls.

UPDATE public.menu_items
SET image_url = NULL,
    updated_at = now()
WHERE image_url IN (
  'https://images.pexels.com/photos/45202/pexels-photo-45202.jpeg?auto=compress&cs=tinysrgb&w=400',
  'https://images.pexels.com/photos/60616/pexels-photo-60616.jpeg?auto=compress&cs=tinysrgb&w=400',
  'https://images.pexels.com/photos/1294759/pexels-photo-1294759.jpeg?auto=compress&cs=tinysrgb&w=400'
);

-- ===== 20261024120000_harden_mobile_money_access.sql =====
/*
# Harden mobile money access

The original mobile-money tables were created for a single-tenant prototype and
granted `anon` full CRUD. Because the anon key ships inside the web bundle, that
made the following possible for anyone on the internet:

- read `mobile_money_config`, including MTN/Airtel/Zamtel API secrets;
- rewrite provider endpoints (for example to point MTN at an attacker server);
- flip `manual_mode`;
- read or forge rows in `mobile_money_payments` and mark payments as paid.

This migration:

1. Adds `manual` to `mobile_money_payments` so the edge function can tell a
   cashier-confirmed payment apart from a provider-requested one.
2. Adds a unique index on `payment_reference` so request retries are idempotent.
3. Restricts `mobile_money_config` to authenticated admins (Settings screen).
4. Restricts `mobile_money_payments` reads to active POS staff.
5. Removes every anon policy and revokes anon table privileges.

Writes to `mobile_money_payments` are intentionally not granted to browser
sessions: only the `mobile-money` edge function (service role) may insert or
update them. The edge function also verifies the caller's JWT and role.
*/

-- ── Helper predicates (security definer avoids recursive RLS lookups) ────────

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = auth.uid()
      AND role = 'admin'
      AND is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_pos_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = auth.uid()
      AND role IN ('admin', 'manager', 'cashier')
      AND is_active = true
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_pos_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_pos_staff() TO authenticated;

-- ── Columns / indexes ───────────────────────────────────────────────────────

ALTER TABLE public.mobile_money_payments
  ADD COLUMN IF NOT EXISTS manual boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mm_payments_reference_unique
  ON public.mobile_money_payments (reference);

-- ── mobile_money_config: admins only, no anon ───────────────────────────────

DROP POLICY IF EXISTS "anon_select_mm_config" ON public.mobile_money_config;
DROP POLICY IF EXISTS "anon_insert_mm_config" ON public.mobile_money_config;
DROP POLICY IF EXISTS "anon_update_mm_config" ON public.mobile_money_config;
DROP POLICY IF EXISTS "anon_delete_mm_config" ON public.mobile_money_config;

DROP POLICY IF EXISTS "admin_select_mm_config" ON public.mobile_money_config;
DROP POLICY IF EXISTS "admin_insert_mm_config" ON public.mobile_money_config;
DROP POLICY IF EXISTS "admin_update_mm_config" ON public.mobile_money_config;
DROP POLICY IF EXISTS "admin_delete_mm_config" ON public.mobile_money_config;

CREATE POLICY "admin_select_mm_config"
  ON public.mobile_money_config FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE POLICY "admin_insert_mm_config"
  ON public.mobile_money_config FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

CREATE POLICY "admin_update_mm_config"
  ON public.mobile_money_config FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "admin_delete_mm_config"
  ON public.mobile_money_config FOR DELETE TO authenticated
  USING (public.is_admin());

-- ── mobile_money_payments: staff read-only from the browser ────────────────

DROP POLICY IF EXISTS "anon_select_mm_payments" ON public.mobile_money_payments;
DROP POLICY IF EXISTS "anon_insert_mm_payments" ON public.mobile_money_payments;
DROP POLICY IF EXISTS "anon_update_mm_payments" ON public.mobile_money_payments;
DROP POLICY IF EXISTS "anon_delete_mm_payments" ON public.mobile_money_payments;

DROP POLICY IF EXISTS "staff_select_mm_payments" ON public.mobile_money_payments;
CREATE POLICY "staff_select_mm_payments"
  ON public.mobile_money_payments FOR SELECT TO authenticated
  USING (public.is_pos_staff());

-- ── Privileges ─────────────────────────────────────────────────────────────

REVOKE ALL ON TABLE public.mobile_money_config FROM anon;
REVOKE ALL ON TABLE public.mobile_money_payments FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mobile_money_config TO authenticated;
GRANT SELECT ON TABLE public.mobile_money_payments TO authenticated;

-- Existing config rows were readable by anon until this migration. Rotate the
-- Airtel client secret and any MTN/Zamtel keys after applying it.
COMMENT ON TABLE public.mobile_money_config IS
  'Provider credentials. Admin-only via RLS; never exposed to anon. Rotate secrets if this table predates 2026-10-24.';

-- ===== 20261024130000_fix_restaurant_order_items_fk.sql =====
/*
# Point restaurant order items at the restaurant menu

The restaurant register stores `menu_items.id` in
`restaurant_order_items.product_id`. The table was originally created with a
foreign key to `zra_products`, so saving an order item fails whenever the menu
item is not also a ZRA product.

This migration replaces that legacy foreign key with one against `menu_items`.
The constraint is added as NOT VALID so existing rows that still point at a
ZRA product do not block deployment. PostgreSQL still enforces the new
constraint for every new insert or update.
*/

DO $$
DECLARE
  constraint_name text;
BEGIN
  -- Drop any existing foreign key on product_id, including installations where
  -- the original constraint received a non-default name.
  FOR constraint_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = ANY (con.conkey)
    WHERE rel.relname = 'restaurant_order_items'
      AND con.contype = 'f'
      AND att.attname = 'product_id'
  LOOP
    EXECUTE format('ALTER TABLE restaurant_order_items DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;

ALTER TABLE restaurant_order_items
  ADD CONSTRAINT restaurant_order_items_product_id_fkey
  FOREIGN KEY (product_id) REFERENCES menu_items(id) ON DELETE RESTRICT NOT VALID;

CREATE INDEX IF NOT EXISTS idx_restaurant_order_items_product_id
  ON restaurant_order_items (product_id);

-- ===== 20261103090000_harden_core_access.sql =====
/*
  Production access hardening.

  The original POS tables were created for a single-tenant demo and granted
  anonymous CRUD. The anon key is shipped in the browser bundle, so those
  policies expose ZRA credentials, invoices and inventory to anyone who can
  load the app. This migration:

  - adds active-staff role helpers,
  - removes anonymous access from operational tables,
  - replaces policies with authenticated role checks,
  - keeps the ZRA API key admin-only, and exposes only non-secret ZRA
    connection fields to staff through `zra_public_config`.

  Apply this after the existing migrations. Tables that are not present in a
  partially-migrated project are skipped safely.
*/

-- ---------------------------------------------------------------------------
-- Role helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = auth.uid()
      AND role = 'admin'
      AND is_active IS TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_manager()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = auth.uid()
      AND role IN ('admin', 'manager')
      AND is_active IS TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_pos_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = auth.uid()
      AND role IN ('admin', 'manager', 'cashier')
      AND is_active IS TRUE
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_manager() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_pos_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_manager() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_pos_staff() TO authenticated;

-- Public, non-sensitive setup probe. The login screen uses this instead of the
-- edge function so a broken function deployment cannot hide first-run setup.
CREATE OR REPLACE FUNCTION public.has_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE role = 'admin'
      AND is_active IS TRUE
  );
$$;

REVOKE ALL ON FUNCTION public.has_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_admin() TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- Staff CRUD (tables used directly by the cashier/floor screens)
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  tbl text;
  pol record;
  tables text[] := ARRAY[
    'restaurant_tables',
    'restaurant_orders',
    'restaurant_order_items',
    'sales_lines',
    'stock_levels'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    IF to_regclass(format('public.%I', tbl)) IS NULL THEN
      CONTINUE;
    END IF;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = tbl
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, tbl);
    END LOOP;

    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', tbl);

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_pos_staff())',
      tbl || '_staff_select', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_pos_staff())',
      tbl || '_staff_insert', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.is_pos_staff()) WITH CHECK (public.is_pos_staff())',
      tbl || '_staff_update', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.is_pos_staff())',
      tbl || '_staff_delete', tbl
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Staff can read and update operational records; only managers can delete.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  tbl text;
  pol record;
  tables text[] := ARRAY[
    'zra_products',
    'zra_invoices',
    'zra_customers',
    'zra_credit_notes',
    'zra_debit_notes',
    'zra_stock_movements'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    IF to_regclass(format('public.%I', tbl)) IS NULL THEN
      CONTINUE;
    END IF;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = tbl
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, tbl);
    END LOOP;

    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', tbl);

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_pos_staff())',
      tbl || '_staff_select', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_pos_staff())',
      tbl || '_staff_insert', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.is_pos_staff()) WITH CHECK (public.is_pos_staff())',
      tbl || '_staff_update', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.is_manager())',
      tbl || '_manager_delete', tbl
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Staff read; managers write.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  tbl text;
  pol record;
  tables text[] := ARRAY[
    'inventory_locations',
    'purchase_orders',
    'purchase_order_items',
    'stock_adjustments',
    'menu_categories',
    'menu_items',
    'zra_suppliers',
    'products'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    IF to_regclass(format('public.%I', tbl)) IS NULL THEN
      CONTINUE;
    END IF;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = tbl
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, tbl);
    END LOOP;

    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', tbl);

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_pos_staff())',
      tbl || '_staff_select', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_manager())',
      tbl || '_manager_insert', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.is_manager()) WITH CHECK (public.is_manager())',
      tbl || '_manager_update', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.is_manager())',
      tbl || '_manager_delete', tbl
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- ZRA configuration: admin-only direct access. Staff get a narrow view.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  pol record;
BEGIN
  IF to_regclass('public.zra_config') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.zra_config ENABLE ROW LEVEL SECURITY';
    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'zra_config'
    LOOP
      EXECUTE format('DROP POLICY %I ON public.zra_config', pol.policyname);
    END LOOP;

    EXECUTE 'REVOKE ALL ON TABLE public.zra_config FROM PUBLIC, anon';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.zra_config TO authenticated';

    EXECUTE 'CREATE POLICY zra_config_admin_select ON public.zra_config FOR SELECT TO authenticated USING (public.is_admin())';
    EXECUTE 'CREATE POLICY zra_config_admin_insert ON public.zra_config FOR INSERT TO authenticated WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY zra_config_admin_update ON public.zra_config FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY zra_config_admin_delete ON public.zra_config FOR DELETE TO authenticated USING (public.is_admin())';

    EXECUTE 'CREATE OR REPLACE VIEW public.zra_public_config AS
      SELECT id, tpin, branch_id, environment, currency, created_at, updated_at
      FROM public.zra_config';
    EXECUTE 'REVOKE ALL ON public.zra_public_config FROM PUBLIC, anon';
    EXECUTE 'GRANT SELECT ON public.zra_public_config TO authenticated';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Audit/notice tables
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  pol record;
BEGIN
  IF to_regclass('public.zra_api_logs') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.zra_api_logs ENABLE ROW LEVEL SECURITY';
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'zra_api_logs'
    LOOP
      EXECUTE format('DROP POLICY %I ON public.zra_api_logs', pol.policyname);
    END LOOP;
    EXECUTE 'REVOKE ALL ON TABLE public.zra_api_logs FROM PUBLIC, anon';
    EXECUTE 'GRANT SELECT ON TABLE public.zra_api_logs TO authenticated';
    EXECUTE 'CREATE POLICY zra_api_logs_staff_select ON public.zra_api_logs FOR SELECT TO authenticated USING (public.is_pos_staff())';
  END IF;

  IF to_regclass('public.zra_notices') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.zra_notices ENABLE ROW LEVEL SECURITY';
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'zra_notices'
    LOOP
      EXECUTE format('DROP POLICY %I ON public.zra_notices', pol.policyname);
    END LOOP;
    EXECUTE 'REVOKE ALL ON TABLE public.zra_notices FROM PUBLIC, anon';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.zra_notices TO authenticated';
    EXECUTE 'CREATE POLICY zra_notices_staff_select ON public.zra_notices FOR SELECT TO authenticated USING (public.is_pos_staff())';
    EXECUTE 'CREATE POLICY zra_notices_admin_insert ON public.zra_notices FOR INSERT TO authenticated WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY zra_notices_admin_update ON public.zra_notices FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY zra_notices_admin_delete ON public.zra_notices FOR DELETE TO authenticated USING (public.is_admin())';
  END IF;
END $$;

-- ===========================================================================
-- 20261120000000_fix_cross_store_admins.sql
-- ===========================================================================

-- Fix cross-store admin visibility: removes non-owner members from all stores,
-- ensures the store owner is an active admin, and sets their profile accordingly.
-- Run this in the Supabase SQL Editor once to reset the database to a clean state.

-- ---------------------------------------------------------------------------
-- 1. Remove non-owner members from every store (keeps only owner as admin).
--    Any previously invited staff are removed; they can be re-added later.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT id, owner_id FROM public.stores LOOP
    -- Delete any store_members row for this store where user_id is not the owner
    DELETE FROM public.store_members
    WHERE store_id = r.id
      AND user_id != r.owner_id;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. For each store, ensure the owner is an active admin in store_members.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT s.id, s.owner_id FROM public.stores s LOOP
    -- If the owner is not already a member, insert them as admin
    INSERT INTO public.store_members (store_id, user_id, role, is_active)
    VALUES (r.id, r.owner_id, 'admin', true)
    ON CONFLICT (store_id, user_id)
    DO UPDATE SET role = 'admin', is_active = true, updated_at = now();

    -- Ensure the owner's profile role is 'admin'
    UPDATE public.user_profiles
    SET role = 'admin', updated_at = now()
    WHERE id = r.owner_id;

    -- Optionally set their profile's active_store_id to this store
    -- (keeps the last store they owned; if they own multiple, stays as-is)
    UPDATE public.user_profiles
    SET active_store_id = r.id, updated_at = now()
    WHERE id = r.owner_id
      AND active_store_id IS NULL;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Backfill: for any user_profiles missing active_store_id, point them
--     to a store where they are an active admin. If none, leave as NULL.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT id, email FROM public.user_profiles WHERE active_store_id IS NULL LOOP
    -- Find any store where this user is an active admin
    UPDATE public.user_profiles
    SET active_store_id = (
      SELECT store_id FROM public.store_members
      WHERE user_id = r.id AND role = 'admin' AND is_active = true
      ORDER BY created_at DESC
      LIMIT 1
    )
    WHERE id = r.id
      AND NOT EXISTS (
        SELECT 1 FROM public.store_members
        WHERE user_id = r.id AND role = 'admin' AND is_active = true
      );
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Grant explicit permissions so the frontend can call RPCs
-- ---------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.current_store_id() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.set_active_store(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_store(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_user_profile() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_store_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_store_admin(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_store_staff(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Clean up any profiles with role != admin who have admin memberships
-- ---------------------------------------------------------------------------
UPDATE public.user_profiles
SET role = 'admin'
WHERE id IN (SELECT user_id FROM store_members WHERE role = 'admin');

-- ---------------------------------------------------------------------------
-- Done. Run: npm run dev (or refresh browser) to pick up the changes.
-- ---------------------------------------------------------------------------

-- ===========================================================================
-- 20261120010000_fix_handle_new_user_trigger.sql
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- Fix: every new sign-up failed with "Database error saving new user"
--
-- The deployed copy of handle_new_user() still tried to insert the literal
-- placeholder 'YOUR_DEFAULT_STORE_ID' into store_members.store_id (uuid), so
-- Postgres aborted the insert on auth.users and Supabase returned HTTP 500.
-- That broke both self sign-up and "Add user" from the Users screen.
--
-- The trigger must only provision the profile. Store membership is handled by
-- create_store() (owner becomes admin) and by the Users screen (admin adds a
-- member), so no default store is needed in a multi-tenant deployment.
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $fn$
begin
  insert into public.user_profiles (id, email, full_name, role, is_active)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    'cashier',
    true
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(nullif(excluded.full_name, ''), public.user_profiles.full_name),
        updated_at = now();

  return new;
exception
  when others then
    -- Never block account creation because of profile provisioning.
    raise warning 'handle_new_user failed for %: %', new.id, sqlerrm;
    return new;
end;
$fn$;

-- Re-attach the trigger so the corrected function is definitely the one used.
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- Make sure the callers that need it can still reach the helper.
grant execute on function public.handle_new_user() to supabase_auth_admin;
grant execute on function public.ensure_user_profile() to authenticated;

-- Backfill profiles for any auth user that was created while the trigger was broken.
insert into public.user_profiles (id, email, full_name, role, is_active)
select
  u.id,
  coalesce(u.email, ''),
  coalesce(u.raw_user_meta_data ->> 'full_name', ''),
  'cashier',
  true
from auth.users u
on conflict (id) do nothing;

-- ===========================================================================
-- 20261120020000_add_store_member_by_email.sql
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- Let a store administrator attach an EXISTING account to their store.
--
-- Until now the only way to gain a membership was to create a brand-new
-- account, so a person who already had a login could never be added to a
-- second store. This RPC looks the account up by email (auth.users is not
-- readable by clients) and inserts the membership, guarded by is_store_admin.
-- ---------------------------------------------------------------------------

create or replace function public.add_store_member_by_email(
  p_store_id uuid,
  p_email text,
  p_role text default 'cashier'
)
returns uuid
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $fn$
declare
  v_uid uuid;
  v_role text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if not public.is_store_admin(p_store_id) then
    raise exception 'Only a store administrator can add users to this store';
  end if;

  if p_email is null or trim(p_email) = '' then
    raise exception 'An email address is required';
  end if;

  v_role := case
    when p_role in ('admin', 'manager', 'cashier', 'viewer') then p_role
    else 'cashier'
  end;

  select u.id into v_uid
  from auth.users u
  where lower(u.email) = lower(trim(p_email))
  limit 1;

  if v_uid is null then
    raise exception 'No account found for %', trim(p_email);
  end if;

  insert into public.store_members (store_id, user_id, role, is_active)
  values (p_store_id, v_uid, v_role, true)
  on conflict (store_id, user_id) do update
    set role = excluded.role,
        is_active = true,
        updated_at = now();

  -- Keep the profile row in sync for display purposes. The per-store role in
  -- store_members is what actually authorises access.
  update public.user_profiles
  set full_name = coalesce(nullif(full_name, ''), split_part(trim(p_email), '@', 1)),
      updated_at = now()
  where id = v_uid;

  return v_uid;
end;
$fn$;

grant execute on function public.add_store_member_by_email(uuid, text, text) to authenticated;

-- ===========================================================================
-- 20261120040000_customers_and_pay_later.sql
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- Migration: Add Customers & Pay Later / Credit Sales
-- ---------------------------------------------------------------------------

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null,
  phone text,
  email text,
  balance numeric default 0,
  created_at timestamptz default now()
);

alter table public.zra_invoices add column if not exists customer_id uuid references public.customers(id);
alter table public.zra_invoices add column if not exists payment_status text default 'paid';
alter table public.zra_invoices add column if not exists balance_due numeric default 0;

alter table public.customers enable row level security;

drop policy if exists "customers_store_select" on public.customers;
create policy "customers_store_select" on public.customers for select using (store_id = current_store_id());

drop policy if exists "customers_store_insert" on public.customers;
create policy "customers_store_insert" on public.customers for insert with check (store_id = current_store_id());

drop policy if exists "customers_store_update" on public.customers;
create policy "customers_store_update" on public.customers for update using (store_id = current_store_id());

grant all on public.customers to authenticated;
