-- The first zra_stock_movements table (migration 20260716125829) was created
-- without a reported_at column. The second migration (20260724114151) used
-- CREATE TABLE IF NOT EXISTS which is a no-op on the existing table, so
-- reported_at was never added. This ALTER adds it.

ALTER TABLE zra_stock_movements
  ADD COLUMN IF NOT EXISTS reported_at timestamp with time zone;
