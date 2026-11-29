-- Printer driver options ported from the WnO POS printer engine.
-- These control the ESC/POS command stream itself (header, beep, drawer kick,
-- auto-cut) and an optional dedicated kitchen ticket printer.

ALTER TABLE public.printer_settings
  ADD COLUMN IF NOT EXISTS header_text text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS beep_on_print boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS open_drawer boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cut_paper boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS kitchen_printer_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS kitchen_auto_print boolean NOT NULL DEFAULT false,
  -- WnO POS advanced ESC/POS commands
  ADD COLUMN IF NOT EXISTS comm_initial text NOT NULL DEFAULT '1b,40',
  ADD COLUMN IF NOT EXISTS comm_title_size text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS comm_cut text NOT NULL DEFAULT '1d,56,00',
  ADD COLUMN IF NOT EXISTS comm_drawer text NOT NULL DEFAULT '1b,70,00,19,fa',
  ADD COLUMN IF NOT EXISTS comm_beep text NOT NULL DEFAULT '1b,42,03,03',
  ADD COLUMN IF NOT EXISTS print_num integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS display_table_name boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS display_staff_name boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS display_order_number boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS display_invoice_number boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS display_order_time boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS display_tax_number boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS enable boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS enable_tip_guide boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS display_barcode boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS show_cancel_item boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS enable_beep boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS enable_drawer boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_raster_image boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS label_format integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS print_separate boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS display_guest_number boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS display_both_names boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS display_category_name boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS display_customer_info boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS display_item_zero_price boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS logo_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS header text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS footer text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS font_size_wn integer NOT NULL DEFAULT 23,
  ADD COLUMN IF NOT EXISTS margin_top integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS margin_bottom integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS margin_left integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS margin_right integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS printer_type integer NOT NULL DEFAULT 31,
  ADD COLUMN IF NOT EXISTS lang text NOT NULL DEFAULT '0',
  ADD COLUMN IF NOT EXISTS pos_device_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bottom_image_name text NOT NULL DEFAULT '',
  -- Hosting/Network
  ADD COLUMN IF NOT EXISTS hosting_ip text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS service_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bt_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS usb_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS model text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS conn_type integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS print_type integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS paper_height integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.printer_settings.header_text IS 'Extra line(s) printed above the company name on every receipt.';
COMMENT ON COLUMN public.printer_settings.beep_on_print IS 'Sound the printer buzzer before each job.';
COMMENT ON COLUMN public.printer_settings.open_drawer IS 'Send the cash drawer kick pulse after a cash receipt.';
COMMENT ON COLUMN public.printer_settings.cut_paper IS 'Send the auto-cut command at the end of each receipt.';
COMMENT ON COLUMN public.printer_settings.kitchen_printer_name IS 'Windows print queue used for kitchen tickets.';
COMMENT ON COLUMN public.printer_settings.kitchen_auto_print IS 'Print a kitchen ticket automatically when an order is sent.';

COMMENT ON COLUMN public.printer_settings.comm_initial IS 'ESC/POS initialization command (hex bytes, comma-separated).';
COMMENT ON COLUMN public.printer_settings.comm_title_size IS 'ESC/POS command for title size (hex bytes).';
COMMENT ON COLUMN public.printer_settings.comm_cut IS 'ESC/POS cut command (hex bytes).';
COMMENT ON COLUMN public.printer_settings.comm_drawer IS 'ESC/POS drawer kick command (hex bytes).';
COMMENT ON COLUMN public.printer_settings.comm_beep IS 'ESC/POS beep command (hex bytes).';
COMMENT ON COLUMN public.printer_settings.print_num IS 'Number of copies to print per job.';
COMMENT ON COLUMN public.printer_settings.display_table_name IS 'Print table/space name on receipt.';
COMMENT ON COLUMN public.printer_settings.display_staff_name IS 'Print staff/cashier name on receipt.';
COMMENT ON COLUMN public.printer_settings.display_order_number IS 'Print order number on receipt.';
COMMENT ON COLUMN public.printer_settings.display_invoice_number IS 'Print invoice number on receipt.';
COMMENT ON COLUMN public.printer_settings.display_order_time IS 'Print order time on receipt.';
COMMENT ON COLUMN public.printer_settings.display_tax_number IS 'Print tax number on receipt.';
COMMENT ON COLUMN public.printer_settings.enable IS 'Enable this printer for use.';
COMMENT ON COLUMN public.printer_settings.enable_tip_guide IS 'Show tip guide on receipt.';
COMMENT ON COLUMN public.printer_settings.display_barcode IS 'Print barcode on receipt.';
COMMENT ON COLUMN public.printer_settings.show_cancel_item IS 'Show cancelled items on receipt.';
COMMENT ON COLUMN public.printer_settings.enable_beep IS 'Enable printer beep.';
COMMENT ON COLUMN public.printer_settings.enable_drawer IS 'Enable cash drawer kick.';
COMMENT ON COLUMN public.printer_settings.is_raster_image IS 'Print logo as raster image.';
COMMENT ON COLUMN public.printer_settings.label_format IS 'Label format type (0=receipt, 1=label, etc.).';
COMMENT ON COLUMN public.printer_settings.print_separate IS 'Print each item on separate receipt.';
COMMENT ON COLUMN public.printer_settings.display_guest_number IS 'Display guest/customer number.';
COMMENT ON COLUMN public.printer_settings.display_both_names IS 'Display both item name and kitchen name.';
COMMENT ON COLUMN public.printer_settings.display_category_name IS 'Display category name on receipt.';
COMMENT ON COLUMN public.printer_settings.display_customer_info IS 'Display customer info on receipt.';
COMMENT ON COLUMN public.printer_settings.display_item_zero_price IS 'Display zero-price items on receipt.';
COMMENT ON COLUMN public.printer_settings.logo_name IS 'Logo file name for printing.';
COMMENT ON COLUMN public.printer_settings.header IS 'Receipt header text (multi-line).';
COMMENT ON COLUMN public.printer_settings.footer IS 'Receipt footer text (multi-line).';
COMMENT ON COLUMN public.printer_settings.font_size_wn IS 'Font size for WnO-style printing.';
COMMENT ON COLUMN public.printer_settings.margin_top IS 'Top margin in dots/mm.';
COMMENT ON COLUMN public.printer_settings.margin_bottom IS 'Bottom margin in dots/mm.';
COMMENT ON COLUMN public.printer_settings.margin_left IS 'Left margin in dots/mm.';
COMMENT ON COLUMN public.printer_settings.margin_right IS 'Right margin in dots/mm.';
COMMENT ON COLUMN public.printer_settings.printer_type IS 'Printer type ID (31=ESC/POS thermal, etc.).';
COMMENT ON COLUMN public.printer_settings.lang IS 'Language code for printing.';
COMMENT ON COLUMN public.printer_settings.pos_device_id IS 'POS device identifier.';
COMMENT ON COLUMN public.printer_settings.bottom_image_name IS 'Bottom logo image file name.';
COMMENT ON COLUMN public.printer_settings.hosting_ip IS 'Hosting server IP for cloud printing.';
COMMENT ON COLUMN public.printer_settings.service_name IS 'Service name for cloud printing.';
COMMENT ON COLUMN public.printer_settings.bt_name IS 'Bluetooth device name for pairing.';
COMMENT ON COLUMN public.printer_settings.usb_name IS 'USB device name for identification.';
COMMENT ON COLUMN public.printer_settings.model IS 'Printer model name.';
COMMENT ON COLUMN public.printer_settings.conn_type IS 'Connection type (0=USB, 1=Network, 2=Bluetooth, etc.).';
COMMENT ON COLUMN public.printer_settings.print_type IS 'Print type (1=Receipt, 2=Kitchen, 3=Label, etc.).';
COMMENT ON COLUMN public.printer_settings.paper_height IS 'Paper height in mm (0=auto/continuous).';