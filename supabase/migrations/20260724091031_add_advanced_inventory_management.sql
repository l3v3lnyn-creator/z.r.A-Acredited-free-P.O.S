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
