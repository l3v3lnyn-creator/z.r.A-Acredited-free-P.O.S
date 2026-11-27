-- Add Bluetooth device fields to printer_settings for storing paired device info
ALTER TABLE printer_settings
  ADD COLUMN IF NOT EXISTS bluetooth_device_id text,
  ADD COLUMN IF NOT EXISTS bluetooth_device_name text;

-- Add last_tested_at and last_test_result for connection test tracking
ALTER TABLE printer_settings
  ADD COLUMN IF NOT EXISTS last_tested_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS last_test_result text;
