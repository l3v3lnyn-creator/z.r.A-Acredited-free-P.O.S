/*
  Production access hardening.

  The original POS tables were created for a single-tenant demo and granted
  anonymous CRUD. The anon key is shipped in the browser bundle, so those
  policies expose ZRA credentials, invoices and inventory to anyone who can
  load the app. This migration:

  - adds active-staff role helpers,
  - removes anonymous access from operational tables,
  - replaces policies with authenticated role checks,
  - keeps the ZRA API key admin-only, and exposes only non-secret ZRA
    connection fields to staff through `zra_public_config`.

  Apply this after the existing migrations. Tables that are not present in a
  partially-migrated project are skipped safely.
*/

-- ---------------------------------------------------------------------------
-- Role helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = auth.uid()
      AND role = 'admin'
      AND is_active IS TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_manager()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = auth.uid()
      AND role IN ('admin', 'manager')
      AND is_active IS TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_pos_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = auth.uid()
      AND role IN ('admin', 'manager', 'cashier')
      AND is_active IS TRUE
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_manager() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_pos_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_manager() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_pos_staff() TO authenticated;

-- Public, non-sensitive setup probe. The login screen uses this instead of the
-- edge function so a broken function deployment cannot hide first-run setup.
CREATE OR REPLACE FUNCTION public.has_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE role = 'admin'
      AND is_active IS TRUE
  );
$$;

REVOKE ALL ON FUNCTION public.has_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_admin() TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- Staff CRUD (tables used directly by the cashier/floor screens)
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  tbl text;
  pol record;
  tables text[] := ARRAY[
    'restaurant_tables',
    'restaurant_orders',
    'restaurant_order_items',
    'sales_lines',
    'stock_levels'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    IF to_regclass(format('public.%I', tbl)) IS NULL THEN
      CONTINUE;
    END IF;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = tbl
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, tbl);
    END LOOP;

    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', tbl);

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_pos_staff())',
      tbl || '_staff_select', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_pos_staff())',
      tbl || '_staff_insert', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.is_pos_staff()) WITH CHECK (public.is_pos_staff())',
      tbl || '_staff_update', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.is_pos_staff())',
      tbl || '_staff_delete', tbl
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Staff can read and update operational records; only managers can delete.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  tbl text;
  pol record;
  tables text[] := ARRAY[
    'zra_products',
    'zra_invoices',
    'zra_customers',
    'zra_credit_notes',
    'zra_debit_notes',
    'zra_stock_movements'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    IF to_regclass(format('public.%I', tbl)) IS NULL THEN
      CONTINUE;
    END IF;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = tbl
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, tbl);
    END LOOP;

    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', tbl);

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_pos_staff())',
      tbl || '_staff_select', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_pos_staff())',
      tbl || '_staff_insert', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.is_pos_staff()) WITH CHECK (public.is_pos_staff())',
      tbl || '_staff_update', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.is_manager())',
      tbl || '_manager_delete', tbl
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Staff read; managers write.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  tbl text;
  pol record;
  tables text[] := ARRAY[
    'inventory_locations',
    'purchase_orders',
    'purchase_order_items',
    'stock_adjustments',
    'menu_categories',
    'menu_items',
    'zra_suppliers',
    'products'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    IF to_regclass(format('public.%I', tbl)) IS NULL THEN
      CONTINUE;
    END IF;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = tbl
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, tbl);
    END LOOP;

    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', tbl);

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_pos_staff())',
      tbl || '_staff_select', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_manager())',
      tbl || '_manager_insert', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.is_manager()) WITH CHECK (public.is_manager())',
      tbl || '_manager_update', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.is_manager())',
      tbl || '_manager_delete', tbl
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- ZRA configuration: admin-only direct access. Staff get a narrow view.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  pol record;
BEGIN
  IF to_regclass('public.zra_config') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.zra_config ENABLE ROW LEVEL SECURITY';
    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'zra_config'
    LOOP
      EXECUTE format('DROP POLICY %I ON public.zra_config', pol.policyname);
    END LOOP;

    EXECUTE 'REVOKE ALL ON TABLE public.zra_config FROM PUBLIC, anon';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.zra_config TO authenticated';

    EXECUTE 'CREATE POLICY zra_config_admin_select ON public.zra_config FOR SELECT TO authenticated USING (public.is_admin())';
    EXECUTE 'CREATE POLICY zra_config_admin_insert ON public.zra_config FOR INSERT TO authenticated WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY zra_config_admin_update ON public.zra_config FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY zra_config_admin_delete ON public.zra_config FOR DELETE TO authenticated USING (public.is_admin())';

    EXECUTE 'CREATE OR REPLACE VIEW public.zra_public_config AS
      SELECT id, tpin, branch_id, environment, currency, created_at, updated_at
      FROM public.zra_config';
    EXECUTE 'REVOKE ALL ON public.zra_public_config FROM PUBLIC, anon';
    EXECUTE 'GRANT SELECT ON public.zra_public_config TO authenticated';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Audit/notice tables
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  pol record;
BEGIN
  IF to_regclass('public.zra_api_logs') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.zra_api_logs ENABLE ROW LEVEL SECURITY';
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'zra_api_logs'
    LOOP
      EXECUTE format('DROP POLICY %I ON public.zra_api_logs', pol.policyname);
    END LOOP;
    EXECUTE 'REVOKE ALL ON TABLE public.zra_api_logs FROM PUBLIC, anon';
    EXECUTE 'GRANT SELECT ON TABLE public.zra_api_logs TO authenticated';
    EXECUTE 'CREATE POLICY zra_api_logs_staff_select ON public.zra_api_logs FOR SELECT TO authenticated USING (public.is_pos_staff())';
  END IF;

  IF to_regclass('public.zra_notices') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.zra_notices ENABLE ROW LEVEL SECURITY';
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'zra_notices'
    LOOP
      EXECUTE format('DROP POLICY %I ON public.zra_notices', pol.policyname);
    END LOOP;
    EXECUTE 'REVOKE ALL ON TABLE public.zra_notices FROM PUBLIC, anon';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.zra_notices TO authenticated';
    EXECUTE 'CREATE POLICY zra_notices_staff_select ON public.zra_notices FOR SELECT TO authenticated USING (public.is_pos_staff())';
    EXECUTE 'CREATE POLICY zra_notices_admin_insert ON public.zra_notices FOR INSERT TO authenticated WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY zra_notices_admin_update ON public.zra_notices FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY zra_notices_admin_delete ON public.zra_notices FOR DELETE TO authenticated USING (public.is_admin())';
  END IF;
END $$;
