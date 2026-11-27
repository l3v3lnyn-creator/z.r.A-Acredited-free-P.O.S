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
