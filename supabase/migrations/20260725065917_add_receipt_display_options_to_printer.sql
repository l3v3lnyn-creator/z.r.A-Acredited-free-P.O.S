/*
# Add receipt display options to printer_settings

Adds boolean columns controlling which details appear on the printed receipt.
All default to a sensible value so existing rows and code keep working.
*/

ALTER TABLE printer_settings
  ADD COLUMN IF NOT EXISTS show_company_name boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_company_address boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_company_tin boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_company_phone boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS show_customer_name boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_payment_method boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_change boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_receipt_number boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_datetime boolean NOT NULL DEFAULT true;
