/*
# Harden mobile money access

The original mobile-money tables were created for a single-tenant prototype and
granted `anon` full CRUD. Because the anon key ships inside the web bundle, that
made the following possible for anyone on the internet:

- read `mobile_money_config`, including MTN/Airtel/Zamtel API secrets;
- rewrite provider endpoints (for example to point MTN at an attacker server);
- flip `manual_mode`;
- read or forge rows in `mobile_money_payments` and mark payments as paid.

This migration:

1. Adds `manual` to `mobile_money_payments` so the edge function can tell a
   cashier-confirmed payment apart from a provider-requested one.
2. Adds a unique index on `payment_reference` so request retries are idempotent.
3. Restricts `mobile_money_config` to authenticated admins (Settings screen).
4. Restricts `mobile_money_payments` reads to active POS staff.
5. Removes every anon policy and revokes anon table privileges.

Writes to `mobile_money_payments` are intentionally not granted to browser
sessions: only the `mobile-money` edge function (service role) may insert or
update them. The edge function also verifies the caller's JWT and role.
*/

-- ── Helper predicates (security definer avoids recursive RLS lookups) ────────

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = auth.uid()
      AND role = 'admin'
      AND is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_pos_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = auth.uid()
      AND role IN ('admin', 'manager', 'cashier')
      AND is_active = true
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_pos_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_pos_staff() TO authenticated;

-- ── Columns / indexes ───────────────────────────────────────────────────────

ALTER TABLE public.mobile_money_payments
  ADD COLUMN IF NOT EXISTS manual boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mm_payments_reference_unique
  ON public.mobile_money_payments (reference);

-- ── mobile_money_config: admins only, no anon ───────────────────────────────

DROP POLICY IF EXISTS "anon_select_mm_config" ON public.mobile_money_config;
DROP POLICY IF EXISTS "anon_insert_mm_config" ON public.mobile_money_config;
DROP POLICY IF EXISTS "anon_update_mm_config" ON public.mobile_money_config;
DROP POLICY IF EXISTS "anon_delete_mm_config" ON public.mobile_money_config;

DROP POLICY IF EXISTS "admin_select_mm_config" ON public.mobile_money_config;
DROP POLICY IF EXISTS "admin_insert_mm_config" ON public.mobile_money_config;
DROP POLICY IF EXISTS "admin_update_mm_config" ON public.mobile_money_config;
DROP POLICY IF EXISTS "admin_delete_mm_config" ON public.mobile_money_config;

CREATE POLICY "admin_select_mm_config"
  ON public.mobile_money_config FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE POLICY "admin_insert_mm_config"
  ON public.mobile_money_config FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

CREATE POLICY "admin_update_mm_config"
  ON public.mobile_money_config FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "admin_delete_mm_config"
  ON public.mobile_money_config FOR DELETE TO authenticated
  USING (public.is_admin());

-- ── mobile_money_payments: staff read-only from the browser ────────────────

DROP POLICY IF EXISTS "anon_select_mm_payments" ON public.mobile_money_payments;
DROP POLICY IF EXISTS "anon_insert_mm_payments" ON public.mobile_money_payments;
DROP POLICY IF EXISTS "anon_update_mm_payments" ON public.mobile_money_payments;
DROP POLICY IF EXISTS "anon_delete_mm_payments" ON public.mobile_money_payments;

DROP POLICY IF EXISTS "staff_select_mm_payments" ON public.mobile_money_payments;
CREATE POLICY "staff_select_mm_payments"
  ON public.mobile_money_payments FOR SELECT TO authenticated
  USING (public.is_pos_staff());

-- ── Privileges ─────────────────────────────────────────────────────────────

REVOKE ALL ON TABLE public.mobile_money_config FROM anon;
REVOKE ALL ON TABLE public.mobile_money_payments FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mobile_money_config TO authenticated;
GRANT SELECT ON TABLE public.mobile_money_payments TO authenticated;

-- Existing config rows were readable by anon until this migration. Rotate the
-- Airtel client secret and any MTN/Zamtel keys after applying it.
COMMENT ON TABLE public.mobile_money_config IS
  'Provider credentials. Admin-only via RLS; never exposed to anon. Rotate secrets if this table predates 2026-10-24.';
