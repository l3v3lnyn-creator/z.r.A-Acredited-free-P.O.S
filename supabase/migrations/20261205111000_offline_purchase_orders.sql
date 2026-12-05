-- ============================================================================
-- Offline purchase orders
-- ============================================================================
-- Creating and receiving purchase orders still wrote straight to PostgREST, so
-- both failed with "TypeError: Failed to fetch" on a till with no network.
--
-- The client now writes the order and its lines to Dexie and queues:
--
--   * purchase_order       -> full-row upsert (draft / sent / received ...)
--   * purchase_order_item  -> full-row upsert (quantity_received changes)
--
-- Stock still moves through the existing `stock_movement` entity, so receiving
-- a PO reuses the offline stock ledger.
--
-- Two schema gaps had to be closed first:
--   * purchase_order_items had no updated_at, which the pull cursor needs;
--   * po_number was globally unique, so two stores could not both use PO-123.
--
-- Safe to run more than once.
-- ============================================================================

-- ── 1. Schema gaps ──────────────────────────────────────────────────────────

ALTER TABLE public.purchase_order_items
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DROP TRIGGER IF EXISTS purchase_orders_touch ON public.purchase_orders;
CREATE TRIGGER purchase_orders_touch
  BEFORE UPDATE ON public.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS purchase_order_items_touch ON public.purchase_order_items;
CREATE TRIGGER purchase_order_items_touch
  BEFORE UPDATE ON public.purchase_order_items
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- PO numbers are only meaningful inside one store.
DROP INDEX IF EXISTS public.purchase_orders_po_number_key;
CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_store_po_number_key
  ON public.purchase_orders (store_id, po_number);

-- Cursor indexes for the pull function.
CREATE INDEX IF NOT EXISTS purchase_orders_store_updated_idx
  ON public.purchase_orders (store_id, updated_at, id);
CREATE INDEX IF NOT EXISTS purchase_order_items_store_updated_idx
  ON public.purchase_order_items (store_id, updated_at, id);

-- ── 2. Push: purchase order entities ────────────────────────────────────────
-- v5 handles the two new entities and delegates everything else to v4, which
-- keeps the location-access and catalogue/order/settings branches intact.

CREATE OR REPLACE FUNCTION public.sync_apply_op_v5(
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
BEGIN
  IF v_entity NOT IN ('purchase_order', 'purchase_order_item') THEN
    RETURN public.sync_apply_op_v4(p_op, p_store_id, p_device_id);
  END IF;

  -- Matches the RLS policy: inventory management is a manager/admin action.
  IF NOT public.is_store_manager(p_store_id) THEN
    RETURN jsonb_build_object(
      'status', 'rejected',
      'error', 'Only an admin or manager can change purchase orders'
    );
  END IF;

  IF v_entity = 'purchase_order' THEN
    v_id := coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid());

    IF v_op = 'delete' THEN
      DELETE FROM public.purchase_orders
      WHERE id = v_id AND store_id = p_store_id;
      RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
    END IF;

    INSERT INTO public.purchase_orders (
      id, store_id, po_number, supplier_id, location_id, status, total, notes,
      expected_date, created_at, updated_at
    ) VALUES (
      v_id,
      p_store_id,
      coalesce(NULLIF(v_payload->>'po_number', ''), 'PO-' || substr(v_id::text, 1, 8)),
      NULLIF(v_payload->>'supplier_id', '')::uuid,
      NULLIF(v_payload->>'location_id', '')::uuid,
      coalesce(NULLIF(v_payload->>'status', ''), 'draft'),
      coalesce((v_payload->>'total')::numeric, 0),
      NULLIF(v_payload->>'notes', ''),
      NULLIF(v_payload->>'expected_date', '')::date,
      coalesce((v_payload->>'created_at')::timestamptz, now()),
      now()
    )
    ON CONFLICT (id) DO UPDATE SET
      po_number = excluded.po_number,
      supplier_id = excluded.supplier_id,
      location_id = excluded.location_id,
      status = excluded.status,
      total = excluded.total,
      notes = excluded.notes,
      expected_date = excluded.expected_date,
      updated_at = now()
    WHERE public.purchase_orders.store_id = p_store_id;

    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id, 'server_updated_at', now());
  END IF;

  -- purchase_order_item
  v_id := coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid());

  IF v_op = 'delete' THEN
    DELETE FROM public.purchase_order_items
    WHERE id = v_id AND store_id = p_store_id;
    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
  END IF;

  INSERT INTO public.purchase_order_items (
    id, store_id, purchase_order_id, product_id, quantity_ordered,
    quantity_received, unit_cost, created_at, updated_at
  ) VALUES (
    v_id,
    p_store_id,
    NULLIF(v_payload->>'purchase_order_id', '')::uuid,
    NULLIF(v_payload->>'product_id', '')::uuid,
    coalesce((v_payload->>'quantity_ordered')::numeric, 0),
    coalesce((v_payload->>'quantity_received')::numeric, 0),
    coalesce((v_payload->>'unit_cost')::numeric, 0),
    coalesce((v_payload->>'created_at')::timestamptz, now()),
    now()
  )
  ON CONFLICT (id) DO UPDATE SET
    purchase_order_id = excluded.purchase_order_id,
    product_id = excluded.product_id,
    quantity_ordered = excluded.quantity_ordered,
    quantity_received = excluded.quantity_received,
    unit_cost = excluded.unit_cost,
    updated_at = now()
  WHERE public.purchase_order_items.store_id = p_store_id;

  RETURN jsonb_build_object('status', 'applied', 'server_id', v_id, 'server_updated_at', now());
END;
$$;

-- ── 3. sync_push routes through v5 ──────────────────────────────────────────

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
        v_result := public.sync_apply_op_v5(v_op, p_store_id, p_device_id)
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

-- ── 4. Pull: expose the purchase order tables ───────────────────────────────
-- Recreated with the current allowlist (including location access) plus the
-- two purchase order tables.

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
    'purchase_order_items'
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
    'purchase_order_items'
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
GRANT EXECUTE ON FUNCTION public.sync_apply_op_v5(jsonb, uuid, text) TO authenticated;
