-- Let every till pull shift closures taken on the other tills.
--
-- 20261206130000 added the table and the push path, but the pull allowlist and
-- the table loop still stopped at role_permissions. A closure made on till A
-- therefore never reached till B. These are the same two functions with
-- `shift_closures` added; nothing else changes.
--
-- Additive and idempotent.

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
    'role_permissions',
    'shift_closures'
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
    'role_permissions',
    'shift_closures'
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

GRANT EXECUTE ON FUNCTION public.sync_pull(uuid, jsonb, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sync_pull_table(uuid, text, timestamptz, uuid, int) TO authenticated;
