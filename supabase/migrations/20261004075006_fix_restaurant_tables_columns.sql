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