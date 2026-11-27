-- Add DigiTax sale detail columns to zra_invoices
-- These store data from the GET /sales/{id} response (DigiTax API)
-- and the constructed ZRA receipt URL for QR code generation
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS serial_number text;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS sales_tax_summary jsonb;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS queue_status text;
