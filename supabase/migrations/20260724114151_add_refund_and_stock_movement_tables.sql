-- Add columns for refund tracking on zra_invoices
ALTER TABLE zra_invoices
  ADD COLUMN IF NOT EXISTS refund_reason text,
  ADD COLUMN IF NOT EXISTS original_invoice_id uuid REFERENCES zra_invoices(id);

-- Create zra_stock_movements table for tracking stock movements reported to ZRA
CREATE TABLE IF NOT EXISTS zra_stock_movements (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  item_id text NOT NULL,
  item_code text,
  quantity numeric NOT NULL,
  action text NOT NULL DEFAULT 'ADD',
  movement_type text NOT NULL DEFAULT '01',
  resulting_stock numeric,
  status text NOT NULL DEFAULT 'pending',
  result_message text,
  reported_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now()
);

ALTER TABLE zra_stock_movements ENABLE ROW LEVEL SECURITY;

CREATE POLICY "select_own_stock_movements" ON zra_stock_movements FOR SELECT
  TO authenticated USING (true);
CREATE POLICY "insert_own_stock_movements" ON zra_stock_movements FOR INSERT
  TO authenticated WITH CHECK (true);
CREATE POLICY "update_own_stock_movements" ON zra_stock_movements FOR UPDATE
  TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "delete_own_stock_movements" ON zra_stock_movements FOR DELETE
  TO authenticated USING (true);

CREATE INDEX IF NOT EXISTS idx_zra_stock_movements_status ON zra_stock_movements (status);
