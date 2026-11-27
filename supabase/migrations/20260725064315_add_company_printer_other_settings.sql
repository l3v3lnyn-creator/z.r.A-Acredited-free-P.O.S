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
