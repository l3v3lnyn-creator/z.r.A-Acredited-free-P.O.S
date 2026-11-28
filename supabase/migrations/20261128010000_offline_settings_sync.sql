-- ============================================================================
-- Offline settings + inventory locations sync
-- ============================================================================
-- The Settings screen used to write straight to Supabase, so offline saves
-- failed with "TypeError: Failed to fetch" and were lost. The client now
-- writes to IndexedDB and queues outbox ops with the new entities:
--
--   * setting  -> one row in zra_config / mobile_money_config /
--                 company_settings / printer_settings / other_settings
--   * location -> one row in inventory_locations
--
-- This migration teaches sync_apply_op about those entities. It delegates
-- every existing entity to the original function so nothing else changes.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.sync_apply_op_v2(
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
  v_table text;
  v_data jsonb;
  v_id uuid;
  v_cols text;
  v_sets text;
BEGIN
  -- -------------------------------------------------------------------------
  -- Settings rows (all five configuration tables)
  -- -------------------------------------------------------------------------
  IF v_entity = 'setting' THEN
    v_table := v_payload->>'table';
    v_data := coalesce(v_payload->'data', '{}'::jsonb);

    IF v_table IS NULL OR v_table NOT IN (
      'zra_config',
      'mobile_money_config',
      'company_settings',
      'printer_settings',
      'other_settings'
    ) THEN
      RETURN jsonb_build_object('status', 'rejected', 'error', 'Unsupported settings table');
    END IF;

    -- Always scope the row to the store the device is allowed to write.
    v_data := v_data || jsonb_build_object('store_id', p_store_id);
    v_id := coalesce(NULLIF(v_data->>'id', '')::uuid, gen_random_uuid());
    v_data := v_data || jsonb_build_object('id', v_id);

    -- Build the column list from the keys actually supplied. This keeps
    -- server-side NOT NULL defaults for columns the client did not send.
    SELECT string_agg(format('%I', key), ', ' ORDER BY ord)
      INTO v_cols
    FROM jsonb_object_keys(v_data) WITH ORDINALITY AS t(key, ord);

    SELECT string_agg(format('%I = excluded.%I', key, key), ', ' ORDER BY ord)
      INTO v_sets
    FROM jsonb_object_keys(v_data) WITH ORDINALITY AS t(key, ord)
    WHERE key NOT IN ('id', 'store_id', 'created_at', 'updated_at');

    IF v_sets IS NULL THEN
      v_sets := 'updated_at = now()';
    ELSE
      v_sets := v_sets || ', updated_at = now()';
    END IF;

    EXECUTE format(
      'INSERT INTO public.%I AS target (%s)
       SELECT %s FROM jsonb_populate_record(null::public.%I, $1)
       ON CONFLICT (store_id) DO UPDATE SET %s
       WHERE target.store_id = $2
       RETURNING id',
      v_table, v_cols, v_cols, v_table, v_sets
    ) INTO v_id USING v_data, p_store_id;

    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id, 'server_updated_at', now());
  END IF;

  -- -------------------------------------------------------------------------
  -- Inventory locations
  -- -------------------------------------------------------------------------
  IF v_entity = 'location' THEN
    v_id := coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid());

    IF v_op = 'delete' THEN
      UPDATE public.inventory_locations
      SET is_active = false, updated_at = now()
      WHERE id = v_id AND store_id = p_store_id;
      RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
    END IF;

    INSERT INTO public.inventory_locations (
      id, store_id, name, code, address, is_active, created_at, updated_at
    ) VALUES (
      v_id,
      p_store_id,
      coalesce(NULLIF(v_payload->>'name', ''), 'Location'),
      coalesce(NULLIF(v_payload->>'code', ''), upper(substr(v_id::text, 1, 6))),
      NULLIF(v_payload->>'address', ''),
      coalesce((v_payload->>'is_active')::boolean, true),
      coalesce((v_payload->>'created_at')::timestamptz, now()),
      now()
    )
    ON CONFLICT (id) DO UPDATE SET
      name = excluded.name,
      code = excluded.code,
      address = excluded.address,
      is_active = excluded.is_active,
      updated_at = now()
    WHERE public.inventory_locations.store_id = p_store_id;

    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id, 'server_updated_at', now());
  END IF;

  -- Everything else keeps the exact previous behaviour.
  RETURN public.sync_apply_op(p_op, p_store_id, p_device_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.sync_apply_op_v2(jsonb, uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- sync_push: identical to the original, but routes through _v2.
-- ----------------------------------------------------------------------------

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
        v_result := public.sync_apply_op_v2(v_op, p_store_id, p_device_id)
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
