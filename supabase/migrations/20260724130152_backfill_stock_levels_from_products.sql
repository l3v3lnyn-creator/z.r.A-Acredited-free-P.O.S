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
