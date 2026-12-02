-- ============================================================================
-- Offline restaurant orders
-- ============================================================================
-- The hospitality register used to write restaurant_orders / order items
-- straight to PostgREST. Taking an order offline failed with
-- "TypeError: Failed to fetch" and the ticket was lost.
--
-- The client now treats orders as local-first records and queues outbox ops
-- with two new entities:
--
--   * restaurant_order       -> one row in restaurant_orders
--   * restaurant_order_item  -> one row in restaurant_order_items
--
-- This migration adds soft-delete support, cursor indexes, teaches the pull
-- RPC about both tables and adds sync_apply_op_v3 (which delegates every
-- existing entity to _v2 so nothing else changes).
--
-- Safe to run more than once.
-- ============================================================================

-- ── 1. Soft delete + cursor indexes ────────────────────────────────────────

ALTER TABLE public.restaurant_orders       ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE public.restaurant_order_items  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS restaurant_orders_store_updated_idx
  ON public.restaurant_orders (store_id, updated_at, id);
CREATE INDEX IF NOT EXISTS restaurant_orders_store_status_idx
  ON public.restaurant_orders (store_id, status);
CREATE INDEX IF NOT EXISTS restaurant_order_items_store_updated_idx
  ON public.restaurant_order_items (store_id, updated_at, id);
CREATE INDEX IF NOT EXISTS restaurant_order_items_order_idx
  ON public.restaurant_order_items (order_id);

-- ── 2. Push: restaurant ordery entities ───────────────────────────────────

CREATE OR REPLACE FUNCTION public.sync_apply_op_v3(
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
  -- -------------------------------------------------------------------------
  -- Orders
  -- -------------------------------------------------------------------------
  IF v_entity = 'restaurant_order' THEN
    v_id := coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid());

    IF v_op = 'delete' THEN
      UPDATE public.restaurant_orders
      SET deleted_at = now(), updated_at = now()
      WHERE id = v_id AND store_id = p_store_id;
      RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
    END IF;

    INSERT INTO public.restaurant_orders (
      id, store_id, order_number, table_id, table_number, status, party_size,
      server_name, invoice_id, subtotal, tax, service_charge, total, location_id,
      created_at, updated_at, deleted_at
    ) VALUES (
      v_id,
      p_store_id,
      coalesce(NULLIF(v_payload->>'order_number', ''), 'ORD-' || substr(v_id::text, 1, 8)),
      NULLIF(v_payload->>'table_id', '')::uuid,
      NULLIF(v_payload->>'table_number', ''),
      coalesce(NULLIF(v_payload->>'status', ''), 'open'),
      coalesce((v_payload->>'party_size')::int, 1),
      NULLIF(v_payload->>'server_name', ''),
      NULLIF(v_payload->>'invoice_id', '')::uuid,
      coalesce((v_payload->>'subtotal')::numeric, 0),
      coalesce((v_payload->>'tax')::numeric, 0),
      coalesce((v_payload->>'service_charge')::numeric, 0),
      coalesce((v_payload->>'total')::numeric, 0),
      NULLIF(v_payload->>'location_id', '')::uuid,
      coalesce((v_payload->>'created_at')::timestamptz, now()),
      now(),
      NULL
    )
    ON CONFLICT (id) DO UPDATE SET
      table_id = excluded.table_id,
      table_number = excluded.table_number,
      status = excluded.status,
      party_size = excluded.party_size,
      server_name = excluded.server_name,
      invoice_id = coalesce(excluded.invoice_id, public.restaurant_orders.invoice_id),
      subtotal = excluded.subtotal,
      tax = excluded.tax,
      service_charge = excluded.service_charge,
      total = excluded.total,
      location_id = excluded.location_id,
      deleted_at = NULL,
      updated_at = now()
    WHERE public.restaurant_orders.store_id = p_store_id;

    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id, 'server_updated_at', now());
  END IF;

  -- -------------------------------------------------------------------------
  -- Order lines
  -- -------------------------------------------------------------------------
  IF v_entity = 'restaurant_order_item' THEN
    v_id := coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid());

    IF v_op = 'delete' THEN
      -- Lines are safe to hard-delete: the order keeps its own totals, and a
      -- deleted line is one the waiter removed before sending.
      DELETE FROM public.restaurant_order_items
      WHERE id = v_id AND store_id = p_store_id;
      RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
    END IF;

    INSERT INTO public.restaurant_order_items (
      id, store_id, order_id, product_id, product_name, plu, quantity,
      unit_price, line_total, vat_cat, course, notes, status, created_at, updated_at
    ) VALUES (
      v_id,
      p_store_id,
      NULLIF(v_payload->>'order_id', '')::uuid,
      NULLIF(v_payload->>'product_id', '')::uuid,
      coalesce(NULLIF(v_payload->>'product_name', ''), 'Item'),
      coalesce(NULLIF(v_payload->>'plu', ''), v_id::text),
      coalesce((v_payload->>'quantity')::int, 1),
      coalesce((v_payload->>'unit_price')::numeric, 0),
      coalesce((v_payload->>'line_total')::numeric, 0),
      coalesce(NULLIF(v_payload->>'vat_cat', ''), 'STANDARD_RATED'),
      coalesce(NULLIF(v_payload->>'course', ''), 'none'),
      NULLIF(v_payload->>'notes', ''),
      coalesce(NULLIF(v_payload->>'status', ''), 'pending'),
      coalesce((v_payload->>'created_at')::timestamptz, now()),
      now()
    )
    ON CONFLICT (id) DO UPDATE SET
      product_name = excluded.product_name,
      quantity = excluded.quantity,
      unit_price = excluded.unit_price,
      line_total = excluded.line_total,
      vat_cat = excluded.vat_cat,
      course = excluded.course,
      notes = excluded.notes,
      status = excluded.status,
      updated_at = now()
    WHERE public.restaurant_order_items.store_id = p_store_id;

    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id, 'server_updated_at', now());
  END IF;

  -- Everything else keeps the exact previous behaviour.
  RETURN public.sync_apply_op_v2(p_op, p_store_id, p_device_id);
END;
$$;

-- ── 3. sync_push routes through _v3 ───────────────────────────────────────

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
        v_result := public.sync_apply_op_v3(v_op, p_store_id, p_device_id)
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

GRANT EXECUTE ON FUNCTION public.sync_push(uuid, text, jsonb) TO authenticated;

-- ── 4. Pull: expose the two new tables ────────────────────────────────────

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
    'cash_transactions',
    'company_settings',
    'other_settings',
    'printer_settings'
  ];
  v_limit int := greatest(1, least(coalesce(p_limit, 500), 2000));
BEGIN
  IF NOT public.is_store_member(p_store_id) THEN
    RAISE EXCEPTION 'Not authorized for this store';
  END IF;

  IF NOT (p_table = ANY(v_allowed)) THEN
    RAISE EXCEPTION 'Unsupported table %', p_table;
  END IF;

  v_sql := format(
    'select coalesce(jsonb_agg(t order by t.updated_at, t.id), ''[]''::jsonb)
       from (
         select * from public.%I
         where store_id = $1
           and (updated_at, id) > ($2, $3)
         order by updated_at, id
         limit $4
       ) t',
    p_table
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
    'company_settings',
    'other_settings',
    'printer_settings'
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
GRANT EXECUTE ON FUNCTION public.sync_apply_op_v3(jsonb, uuid, text) TO authenticated;
