-- Starter dining tables so restaurant mode is usable out of the box.
-- Safe to re-run: only inserts table numbers that do not already exist.
INSERT INTO public.restaurant_tables (table_number, seats, section, status, is_active)
SELECT v.table_number, v.seats, v.section, 'available', true
FROM (VALUES
  ('T1',  2, 'Main'),
  ('T2',  2, 'Main'),
  ('T3',  4, 'Main'),
  ('T4',  4, 'Main'),
  ('T5',  4, 'Main'),
  ('T6',  6, 'Main'),
  ('T7',  4, 'Terrace'),
  ('T8',  4, 'Terrace'),
  ('T9',  6, 'Terrace'),
  ('T10', 2, 'Bar'),
  ('T11', 2, 'Bar'),
  ('T12', 4, 'Bar')
) AS v(table_number, seats, section)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.restaurant_tables t
  WHERE t.table_number = v.table_number
);
