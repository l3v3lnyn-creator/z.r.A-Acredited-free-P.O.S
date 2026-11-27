-- Add retry tracking columns to zra_invoices for compliance retry queue
ALTER TABLE zra_invoices
  ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_retry_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS next_retry_at timestamp with time zone;

-- Add digitax_id and sync status to zra_customers for SIS registration tracking
ALTER TABLE zra_customers
  ADD COLUMN IF NOT EXISTS sync_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS last_sync_error text,
  ADD COLUMN IF NOT EXISTS synced_at timestamp with time zone;

-- Index for finding pending/failed invoices that need retry
CREATE INDEX IF NOT EXISTS idx_zra_invoices_retry
  ON zra_invoices (sale_status, next_retry_at)
  WHERE sale_status IN ('failed', 'pending');

-- Index for finding customers not yet synced to SIS
CREATE INDEX IF NOT EXISTS idx_zra_customers_sync
  ON zra_customers (sync_status)
  WHERE sync_status = 'pending';
