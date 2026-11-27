/*
# Add print layout settings to printer_settings

Adds columns controlling receipt layout: font size, logo display, cashier
name, tax breakdown, barcode/QR, header alignment, line spacing, and margin.
All nullable-with-defaults so existing rows and code keep working.
*/

ALTER TABLE printer_settings
  ADD COLUMN IF NOT EXISTS font_size text NOT NULL DEFAULT 'medium',
  ADD COLUMN IF NOT EXISTS show_logo boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_cashier_name boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_tax_breakdown boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_barcode boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS header_alignment text NOT NULL DEFAULT 'center',
  ADD COLUMN IF NOT EXISTS line_spacing text NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS margin int NOT NULL DEFAULT 0;
