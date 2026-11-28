-- Printer driver options ported from the WnO POS printer engine.
-- These control the ESC/POS command stream itself (header, beep, drawer kick,
-- auto-cut) and an optional dedicated kitchen ticket printer.

ALTER TABLE public.printer_settings
  ADD COLUMN IF NOT EXISTS header_text text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS beep_on_print boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS open_drawer boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cut_paper boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS kitchen_printer_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS kitchen_auto_print boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.printer_settings.header_text IS 'Extra line(s) printed above the company name on every receipt.';
COMMENT ON COLUMN public.printer_settings.beep_on_print IS 'Sound the printer buzzer before each job.';
COMMENT ON COLUMN public.printer_settings.open_drawer IS 'Send the cash drawer kick pulse after a cash receipt.';
COMMENT ON COLUMN public.printer_settings.cut_paper IS 'Send the auto-cut command at the end of each receipt.';
COMMENT ON COLUMN public.printer_settings.kitchen_printer_name IS 'Windows print queue used for kitchen tickets.';
COMMENT ON COLUMN public.printer_settings.kitchen_auto_print IS 'Print a kitchen ticket automatically when an order is sent.';
