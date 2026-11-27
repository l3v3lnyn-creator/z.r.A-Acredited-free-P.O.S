-- Add columns to support manual mobile money mode (no API keys required)
-- business_msisdn: the business's own mobile money phone number (per provider)
-- manual_mode: when true, payments are confirmed manually by the cashier
--   instead of sending a USSD prompt via the provider API

ALTER TABLE mobile_money_config
  ADD COLUMN IF NOT EXISTS mtn_business_msisdn text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS airtel_business_msisdn text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS zamtel_business_msisdn text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS manual_mode boolean NOT NULL DEFAULT true;

-- Add a column to mark when a manual payment was confirmed by the cashier
ALTER TABLE mobile_money_payments
  ADD COLUMN IF NOT EXISTS manual_confirmed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS confirmed_by text,
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;
