-- ============================================================================
-- Per-user location access
-- ============================================================================
-- A cashier used to see every inventory location because the location switcher
-- read `inventory_locations` straight from PostgREST and every store member can
-- SELECT the whole store. Admins can now choose which locations a user sees.
--
-- The access rules are cached in Dexie by the sync engine, so the restriction
-- keeps working offline and an assignment made offline is pushed on reconnect.
--
-- Safe to run more than once.
-- ============================================================================

-- ── 1. Tables ───────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.location_access_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  all_locations boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, user_id)
);

CREATE INDEX IF NOT EXISTS location_access_settings_store_idx
  ON public.location_access_settings (store_id);
CREATE INDEX IF NOT EXISTS location_access_settings_user_idx
  ON public.location_access_settings (user_id);

CREATE TABLE IF NOT EXISTS public.location_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.inventory_locations(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, user_id, location_id)
);

CREATE INDEX IF NOT EXISTS location_access_store_user_idx
  ON public.location_access (store_id, user_id);
CREATE INDEX IF NOT EXISTS location_access_location_idx
  ON public.location_access (location_id);

-- ── 2. Row level security ───────────────────────────────────────────────────
-- Users can read their own assignment; admins and managers can read/write the
-- whole store so the Users screen can edit assignments.

ALTER TABLE public.location_access_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.location_access ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS location_access_settings_select ON public.location_access_settings;
DROP POLICY IF EXISTS location_access_settings_insert ON public.location_access_settings;
DROP POLICY IF EXISTS location_access_settings_update ON public.location_access_settings;
DROP POLICY IF EXISTS location_access_settings_delete ON public.location_access_settings;

CREATE POLICY location_access_settings_select ON public.location_access_settings
  FOR SELECT TO authenticated
  USING (
    store_id = public.current_store_id()
    AND (
      user_id = auth.uid()
      OR public.is_store_admin(store_id)
      OR public.is_store_manager(store_id)
    )
  );

CREATE POLICY location_access_settings_insert ON public.location_access_settings
  FOR INSERT TO authenticated
  WITH CHECK (
    store_id = public.current_store_id()
    AND (public.is_store_admin(store_id) OR public.is_store_manager(store_id))
  );

CREATE POLICY location_access_settings_update ON public.location_access_settings
  FOR UPDATE TO authenticated
  USING (
    store_id = public.current_store_id()
    AND (public.is_store_admin(store_id) OR public.is_store_manager(store_id))
  )
  WITH CHECK (
    store_id = public.current_store_id()
    AND (public.is_store_admin(store_id) OR public.is_store_manager(store_id))
  );

CREATE POLICY location_access_settings_delete ON public.location_access_settings
  FOR DELETE TO authenticated
  USING (
    store_id = public.current_store_id()
    AND (public.is_store_admin(store_id) OR public.is_store_manager(store_id))
  );

DROP POLICY IF EXISTS location_access_select ON public.location_access;
DROP POLICY IF EXISTS location_access_insert ON public.location_access;
DROP POLICY IF EXISTS location_access_update ON public.location_access;
DROP POLICY IF EXISTS location_access_delete ON public.location_access;

CREATE POLICY location_access_select ON public.location_access
  FOR SELECT TO authenticated
  USING (
    store_id = public.current_store_id()
    AND (
      user_id = auth.uid()
      OR public.is_store_admin(store_id)
      OR public.is_store_manager(store_id)
    )
  );

CREATE POLICY location_access_insert ON public.location_access
  FOR INSERT TO authenticated
  WITH CHECK (
    store_id = public.current_store_id()
    AND (public.is_store_admin(store_id) OR public.is_store_manager(store_id))
  );

CREATE POLICY location_access_update ON public.location_access
  FOR UPDATE TO authenticated
  USING (
    store_id = public.current_store_id()
    AND (public.is_store_admin(store_id) OR public.is_store_manager(store_id))
  )
  WITH CHECK (
    store_id = public.current_store_id()
    AND (public.is_store_admin(store_id) OR public.is_store_manager(store_id))
  );

CREATE POLICY location_access_delete ON public.location_access
  FOR DELETE TO authenticated
  USING (
    store_id = public.current_store_id()
    AND (public.is_store_admin(store_id) OR public.is_store_manager(store_id))
  );

-- The old store-wide SELECT policy still exists. Make the location rule a
-- restrictive policy so direct PostgREST reads respect the assignment too.
DROP POLICY IF EXISTS inventory_locations_location_access ON public.inventory_locations;
CREATE POLICY inventory_locations_location_access ON public.inventory_locations
  AS RESTRICTIVE
  FOR SELECT TO authenticated
  USING (
    public.is_store_admin(store_id)
    OR public.is_store_manager(store_id)
    OR NOT EXISTS (
      SELECT 1
      FROM public.location_access_settings s
      WHERE s.store_id = inventory_locations.store_id
        AND s.user_id = auth.uid()
        AND s.all_locations = false
    )
    OR EXISTS (
      SELECT 1
      FROM public.location_access a
      WHERE a.store_id = inventory_locations.store_id
        AND a.user_id = auth.uid()
        AND a.location_id = inventory_locations.id
    )
  );

-- ── 3. Push: assignment op ──────────────────────────────────────────────────
-- v4 handles the new `location_access` entity and delegates everything else to
-- v3 so the existing catalogue/order/settings branches stay untouched.

CREATE OR REPLACE FUNCTION public.sync_apply_op_v4(
  p_op jsonb,
  p_store_id uuid,
  p_device_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_entity text := p_op->>'entity';
  v_payload jsonb := coalesce(p_op->'payload', '{}'::jsonb);
  v_user uuid;
  v_all boolean;
  v_locations jsonb;
BEGIN
  IF v_entity = 'location_access' THEN
    IF NOT (public.is_store_admin(p_store_id) OR public.is_store_manager(p_store_id)) THEN
      RETURN jsonb_build_object(
        'status', 'rejected',
        'error', 'Only an admin or manager can change location access'
      );
    END IF;

    v_user := NULLIF(v_payload->>'user_id', '')::uuid;
    IF v_user IS NULL THEN
      RETURN jsonb_build_object('status', 'rejected', 'error', 'Missing user_id');
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.store_members
      WHERE store_id = p_store_id AND user_id = v_user
    ) THEN
      RETURN jsonb_build_object('status', 'rejected', 'error', 'User is not a member of this store');
    END IF;

    v_all := coalesce((v_payload->>'all_locations')::boolean, true);
    v_locations := coalesce(v_payload->'location_ids', '[]'::jsonb);
    IF jsonb_typeof(v_locations) <> 'array' THEN
      v_locations := '[]'::jsonb;
    END IF;

    INSERT INTO public.location_access_settings (store_id, user_id, all_locations)
    VALUES (p_store_id, v_user, v_all)
    ON CONFLICT (store_id, user_id) DO UPDATE SET
      all_locations = excluded.all_locations,
      updated_at = now();

    DELETE FROM public.location_access
    WHERE store_id = p_store_id AND user_id = v_user;

    IF NOT v_all THEN
      INSERT INTO public.location_access (store_id, user_id, location_id)
      SELECT p_store_id, v_user, l.id
      FROM public.inventory_locations l
      JOIN jsonb_array_elements_text(v_locations) AS wanted(id) ON wanted.id::uuid = l.id
      WHERE l.store_id = p_store_id
      ON CONFLICT (store_id, user_id, location_id) DO NOTHING;
    END IF;

    RETURN jsonb_build_object(
      'status', 'applied',
      'server_id', v_user,
      'server_updated_at', now()
    );
  END IF;

  RETURN public.sync_apply_op_v3(p_op, p_store_id, p_device_id);
END;
$$;

-- ── 4. sync_push routes through v4 ──────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.sync_push(
  p_store_id uuid,
  p_device_id text,
  p_ops jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_op jsonb;
  v_result jsonb;
  v_results jsonb := '[]'::jsonb;
  v_exists boolean;
BEGIN
  IF NOT public.is_store_member(p_store_id) THEN
    RAISE EXCEPTION 'Not authorized for this store';
  END IF;

  FOR v_op IN SELECT * FROM jsonb_array_elements(coalesce(p_ops, '[]'::jsonb)) LOOP
    IF NULLIF(v_op->>'op_id', '') IS NULL THEN
      CONTINUE;
    END IF;

    SELECT exists(
      SELECT 1 FROM public.sync_ops WHERE op_id = (v_op->>'op_id')::uuid
    ) INTO v_exists;

    IF v_exists THEN
      v_result := jsonb_build_object('op_id', v_op->>'op_id', 'status', 'duplicate');
    ELSE
      BEGIN
        v_result := public.sync_apply_op_v4(v_op, p_store_id, p_device_id)
                    || jsonb_build_object('op_id', v_op->>'op_id');

        INSERT INTO public.sync_ops (op_id, store_id, device_id, entity, entity_id, result)
        VALUES (
          (v_op->>'op_id')::uuid,
          p_store_id,
          coalesce(p_device_id, 'unknown'),
          coalesce(v_op->>'entity', 'unknown'),
          coalesce(v_op->>'entity_id', ''),
          v_result
        )
        ON CONFLICT (op_id) DO NOTHING;
      EXCEPTION WHEN OTHERS THEN
        v_result := jsonb_build_object(
          'op_id', v_op->>'op_id',
          'status', 'rejected',
          'error', SQLERRM
        );
      END;
    END IF;

    v_results := v_results || v_result;
  END LOOP;

  RETURN v_results;
END;
$$;

-- ── 5. Pull: expose access tables and filter locations ──────────────────────

CREATE OR REPLACE FUNCTION public.sync_pull_table(
  p_store_id uuid,
  p_table text,
  p_since timestamptz,
  p_since_id uuid,
  p_limit int
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rows jsonb;
  v_next jsonb;
  v_has_more boolean;
  v_sql text;
  v_filter text := '';
  v_allowed text[] := array[
    'zra_products',
    'customers',
    'zra_invoices',
    'menu_categories',
    'menu_items',
    'restaurant_tables',
    'restaurant_orders',
    'restaurant_order_items',
    'inventory_locations',
    'stock_levels',
    'departments',
    'restaurant_table_groups',
    'restaurant_kitchen_displays',
    'restaurant_courses',
    'restaurant_modifier_groups',
    'restaurant_payment_methods',
    'cash_transactions',
    'company_settings',
    'other_settings',
    'printer_settings',
    'location_access_settings',
    'location_access'
  ];
  v_limit int := greatest(1, least(coalesce(p_limit, 500), 2000));
BEGIN
  IF NOT public.is_store_member(p_store_id) THEN
    RAISE EXCEPTION 'Not authorized for this store';
  END IF;

  IF NOT (p_table = ANY(v_allowed)) THEN
    RAISE EXCEPTION 'Unsupported table %', p_table;
  END IF;

  -- A restricted cashier only receives the locations they were assigned, so
  -- the offline cache cannot show the rest even before the UI filters.
  IF p_table = 'inventory_locations' THEN
    v_filter := '
      and (
        public.is_store_admin($1)
        or public.is_store_manager($1)
        or not exists (
          select 1 from public.location_access_settings s
          where s.store_id = $1 and s.user_id = auth.uid() and s.all_locations = false
        )
        or exists (
          select 1 from public.location_access a
          where a.store_id = $1 and a.user_id = auth.uid()
            and a.location_id = inventory_locations.id
        )
      )';
  ELSIF p_table = 'location_access_settings' OR p_table = 'location_access' THEN
    v_filter := '
      and (
        user_id = auth.uid()
        or public.is_store_admin($1)
        or public.is_store_manager($1)
      )';
  END IF;

  v_sql := format(
    'select coalesce(jsonb_agg(t order by t.updated_at, t.id), ''[]''::jsonb)
       from (
         select * from public.%I
         where store_id = $1
           and (updated_at, id) > ($2, $3)
           %s
         order by updated_at, id
         limit $4
       ) t',
    p_table,
    v_filter
  );

  EXECUTE v_sql
    INTO v_rows
    USING p_store_id,
          coalesce(p_since, 'epoch'::timestamptz),
          coalesce(p_since_id, '00000000-0000-0000-0000-000000000000'::uuid),
          v_limit;

  v_has_more := jsonb_array_length(v_rows) >= v_limit;

  IF jsonb_array_length(v_rows) > 0 THEN
    v_next := jsonb_build_object(
      'ts', v_rows -> -1 ->> 'updated_at',
      'id', v_rows -> -1 ->> 'id'
    );
  ELSE
    v_next := jsonb_build_object(
      'ts', coalesce(p_since, 'epoch'::timestamptz),
      'id', coalesce(p_since_id, '00000000-0000-0000-0000-000000000000'::uuid)
    );
  END IF;

  RETURN jsonb_build_object('rows', v_rows, 'next_cursor', v_next, 'has_more', v_has_more);
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_pull(
  p_store_id uuid,
  p_cursors jsonb DEFAULT '{}'::jsonb,
  p_limit int DEFAULT 500
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tables text[] := array[
    'zra_products',
    'customers',
    'zra_invoices',
    'menu_categories',
    'menu_items',
    'restaurant_tables',
    'restaurant_orders',
    'restaurant_order_items',
    'inventory_locations',
    'stock_levels',
    'departments',
    'restaurant_table_groups',
    'restaurant_kitchen_displays',
    'restaurant_courses',
    'restaurant_modifier_groups',
    'restaurant_payment_methods',
    'company_settings',
    'other_settings',
    'printer_settings',
    'location_access_settings',
    'location_access'
  ];
  v_t text;
  v_key text;
  v_cur jsonb;
  v_result jsonb := '{}'::jsonb;
BEGIN
  IF NOT public.is_store_member(p_store_id) THEN
    RAISE EXCEPTION 'Not authorized for this store';
  END IF;

  FOREACH v_t IN ARRAY v_tables LOOP
    v_key := CASE v_t
      WHEN 'zra_products' THEN 'products'
      WHEN 'zra_invoices' THEN 'invoices'
      ELSE v_t
    END;
    v_cur := coalesce(p_cursors -> v_key, '{}'::jsonb);

    v_result := v_result || jsonb_build_object(
      v_key,
      public.sync_pull_table(
        p_store_id,
        v_t,
        NULLIF(v_cur->>'ts', '')::timestamptz,
        NULLIF(v_cur->>'id', '')::uuid,
        p_limit
      )
    );
  END LOOP;

  RETURN jsonb_build_object(
    'server_time', now(),
    'tables', v_result
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.sync_push(uuid, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sync_pull(uuid, jsonb, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sync_pull_table(uuid, text, timestamptz, uuid, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sync_apply_op_v4(jsonb, uuid, text) TO authenticated;
