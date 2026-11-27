/*
# Cash transactions (pay in, pay out, expenses)

Tracks manual cash movements: pay-in (cash added to till/float),
pay-out (cash removed for non-expense purposes), and expenses
(operational costs like rent, utilities, supplies).

## Table: cash_transactions
- id (uuid PK)
- type (text): 'pay_in' | 'pay_out' | 'expense'
- amount (numeric): positive amount
- category (text): for expenses — e.g. rent, utilities, supplies, transport, other.
  Empty for pay_in/pay_out.
- description (text): reason / note
- reference (text): optional reference number
- location_id (uuid FK): which location this applies to
- created_by (uuid): user who recorded it
- created_at, updated_at (timestamptz)

## Security
- RLS enabled. SELECT for authenticated. INSERT/UPDATE/DELETE for admin+manager
  via user_profiles role check.
*/

CREATE TABLE IF NOT EXISTS cash_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN ('pay_in', 'pay_out', 'expense')),
  amount numeric NOT NULL DEFAULT 0,
  category text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  reference text,
  location_id uuid REFERENCES inventory_locations(id) ON DELETE SET NULL,
  created_by uuid REFERENCES user_profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cash_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_cash_tx" ON cash_transactions;
CREATE POLICY "read_cash_tx" ON cash_transactions FOR SELECT
  TO authenticated USING (true);

DROP POLICY IF EXISTS "mgr_insert_cash_tx" ON cash_transactions;
CREATE POLICY "mgr_insert_cash_tx" ON cash_transactions FOR INSERT
  TO authenticated WITH CHECK (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role IN ('admin', 'manager'))
  );

DROP POLICY IF EXISTS "mgr_update_cash_tx" ON cash_transactions;
CREATE POLICY "mgr_update_cash_tx" ON cash_transactions FOR UPDATE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role IN ('admin', 'manager'))
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role IN ('admin', 'manager'))
  );

DROP POLICY IF EXISTS "mgr_delete_cash_tx" ON cash_transactions;
CREATE POLICY "mgr_delete_cash_tx" ON cash_transactions FOR DELETE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role IN ('admin', 'manager'))
  );
