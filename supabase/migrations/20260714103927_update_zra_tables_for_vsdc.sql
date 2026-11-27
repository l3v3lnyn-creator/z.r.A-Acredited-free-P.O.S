/*
# Update ZRA tables for VSDC API compatibility

## Purpose
The fabricverse/smart-invoice-api uses the raw ZRA VSDC API which has a different
data model than the initial Chrilan-based schema. This migration adds VSDC-specific
columns to the existing tables without dropping any existing data.

## Changes

### zra_config
- Added `vsdc_serial` (text) - VSDC device serial number
- Added `environment` (text) - 'production' or 'sandbox'
- Added `timeout` (integer) - request timeout in seconds

### zra_products
- Added `item_cd` (text) - VSDC item code (unique per item)
- Added `item_cls_cd` (text) - VSDC item class code
- Added `item_ty_cd` (text) - VSDC item type code (1=raw, 2=finished, 3=service)
- Added `pkg_unit_cd` (text) - VSDC package unit code
- Added `qty_unit_cd` (text) - VSDC quantity unit code
- Added `tax_ty_cd` (text) - VSDC tax type code
- Added `bcd` (text) - barcode
- Added `item_expr_dt` (text) - expiry date
- Added `use_yn` (text) - use yes/no flag

### zra_invoices
- Added `invc_no` (text) - VSDC invoice number
- Added `tot_item_cnt` (integer) - total item count
- Added `tot_taxbl_amt` (numeric) - total taxable amount
- Added `tot_tax_amt` (numeric) - total tax amount
- Added `tot_amt` (numeric) - total amount
- Added `sales_lines` (jsonb) - VSDC sales line items
- Added `result_dt` (text) - VSDC result date
- Added `sales_type` (text) - sales type code

## Security
- No RLS changes (existing policies cover new columns automatically)
*/

-- zra_config additions
ALTER TABLE zra_config ADD COLUMN IF NOT EXISTS vsdc_serial text NOT NULL DEFAULT '';
ALTER TABLE zra_config ADD COLUMN IF NOT EXISTS environment text NOT NULL DEFAULT 'production';
ALTER TABLE zra_config ADD COLUMN IF NOT EXISTS timeout integer NOT NULL DEFAULT 30;

-- zra_products additions (VSDC item model)
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS item_cd text;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS item_cls_cd text;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS item_ty_cd text NOT NULL DEFAULT '2';
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS pkg_unit_cd text NOT NULL DEFAULT 'NT';
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS qty_unit_cd text NOT NULL DEFAULT 'UOS';
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS tax_ty_cd text NOT NULL DEFAULT 'A';
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS bcd text;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS item_expr_dt text;
ALTER TABLE zra_products ADD COLUMN IF NOT EXISTS use_yn text NOT NULL DEFAULT 'Y';

-- zra_invoices additions (VSDC sales model)
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS invc_no text;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS tot_item_cnt integer;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS tot_taxbl_amt numeric(18,2);
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS tot_tax_amt numeric(18,2);
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS tot_amt numeric(18,2);
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS sales_lines jsonb;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS result_dt text;
ALTER TABLE zra_invoices ADD COLUMN IF NOT EXISTS sales_type text NOT NULL DEFAULT 'N';

-- Update default base_url to VSDC standard
ALTER TABLE zra_config ALTER COLUMN base_url SET DEFAULT 'https://vsdc.zra.org.zm';

CREATE INDEX IF NOT EXISTS idx_zra_products_item_cd ON zra_products(item_cd);
CREATE INDEX IF NOT EXISTS idx_zra_invoices_invc_no ON zra_invoices(invc_no);
