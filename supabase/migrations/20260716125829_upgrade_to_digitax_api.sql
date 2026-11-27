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
