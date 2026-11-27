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
