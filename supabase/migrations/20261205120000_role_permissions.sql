-- ============================================================================
-- WnO-style role permissions
-- ============================================================================
-- The POS now stores one bitmask per (store, role, function), matching the
-- WnO POS "Role Permission" module. The client writes locally first and queues
-- a `role_permission` op, so an admin can change access on an offline till.
--
--   * admin always keeps full access (the recovery role);
--   * only a store admin may change the masks;
--   * every store member may read the masks so offline enforcement works.
--
-- Safe to run more than once.
-- ============================================================================

-- ── 1. Table ────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.role_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin', 'manager', 'cashier', 'viewer')),
  function_id integer NOT NULL,
  function_value integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS role_permissions_store_role_function_key
  ON public.role_permissions (store_id, role, function_id);

CREATE INDEX IF NOT EXISTS role_permissions_store_updated_idx
  ON public.role_permissions (store_id, updated_at, id);

DROP TRIGGER IF EXISTS role_permissions_touch ON public.role_permissions;
CREATE TRIGGER role_permissions_touch
  BEFORE UPDATE ON public.role_permissions
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS role_permissions_select ON public.role_permissions;
CREATE POLICY role_permissions_select ON public.role_permissions
  FOR SELECT TO authenticated
  USING (public.is_store_member(store_id));

DROP POLICY IF EXISTS role_permissions_write ON public.role_permissions;
CREATE POLICY role_permissions_write ON public.role_permissions
  FOR ALL TO authenticated
  USING (public.is_store_admin(store_id))
  WITH CHECK (public.is_store_admin(store_id));

-- ── 2. Push: role_permission entity ─────────────────────────────────────────
-- v6 handles role permissions and delegates everything else to v5.

CREATE OR REPLACE FUNCTION public.sync_apply_op_v6(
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
  v_op text := coalesce(p_op->>'op', 'insert');
  v_payload jsonb := coalesce(p_op->'payload', '{}'::jsonb);
  v_id uuid;
  v_role text;
  v_function_id integer;
BEGIN
  IF v_entity <> 'role_permission' THEN
    RETURN public.sync_apply_op_v5(p_op, p_store_id, p_device_id);
  END IF;

  IF NOT public.is_store_admin(p_store_id) THEN
    RETURN jsonb_build_object(
      'status', 'rejected',
      'error', 'Only an admin can change role permissions'
    );
  END IF;

  v_id := coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid());

  IF v_op = 'delete' THEN
    DELETE FROM public.role_permissions
    WHERE id = v_id AND store_id = p_store_id;
    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
  END IF;

  v_role := v_payload->>'role';
  v_function_id := (v_payload->>'function_id')::integer;

  IF v_role NOT IN ('admin', 'manager', 'cashier', 'viewer') OR v_function_id IS NULL THEN
    RETURN jsonb_build_object(
      'status', 'rejected',
      'error', 'Invalid role permission payload'
    );
  END IF;

  -- Admin is immutable: keep every bit set even if a payload says otherwise.
  INSERT INTO public.role_permissions (
    id, store_id, role, function_id, function_value, created_at, updated_at
  ) VALUES (
    v_id,
    p_store_id,
    v_role,
    v_function_id,
    CASE
      WHEN v_role = 'admin' THEN 2147483647
      ELSE coalesce((v_payload->>'function_value')::integer, 0)
    END,
    coalesce((v_payload->>'created_at')::timestamptz, now()),
    now()
  )
  ON CONFLICT (store_id, role, function_id) DO UPDATE SET
    function_value = excluded.function_value,
    updated_at = now()
  WHERE public.role_permissions.store_id = p_store_id;

  RETURN jsonb_build_object('status', 'applied', 'server_id', v_id, 'server_updated_at', now());
END;
$$;

-- ── 3. sync_push routes through v6 ──────────────────────────────────────────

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
        v_result := public.sync_apply_op_v6(v_op, p_store_id, p_device_id)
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

-- ── 4. Pull: expose role_permissions ────────────────────────────────────────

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
    'location_access',
    'purchase_orders',
    'purchase_order_items',
    'role_permissions'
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
    'location_access',
    'purchase_orders',
    'purchase_order_items',
    'role_permissions'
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
GRANT EXECUTE ON FUNCTION public.sync_apply_op_v6(jsonb, uuid, text) TO authenticated;
