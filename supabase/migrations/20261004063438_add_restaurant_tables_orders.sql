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