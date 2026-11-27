/*
# Add location_id to zra_invoices

1. Changes
- Adds `location_id` column (uuid, nullable) to `zra_invoices`.
- Adds a foreign key from `zra_invoices.location_id` to `inventory_locations.id` with ON DELETE SET NULL.
- Adds an index on `location_id` for efficient filtering.
2. Notes
- Nullable so existing sales are unaffected (they simply have no location).
- New sales will be stamped with the active location from the POS header switcher.
*/

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'zra_invoices' AND column_name = 'location_id'
  ) THEN
    ALTER TABLE zra_invoices ADD COLUMN location_id uuid REFERENCES inventory_locations(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_zra_invoices_location_id ON zra_invoices(location_id);
