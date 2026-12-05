-- ============================================================================
-- Offline settings lists
-- ============================================================================
-- Table groups, kitchen displays, courses, modifier groups and payment methods
-- still wrote straight to PostgREST, so adding one in Settings failed with
-- "TypeError: Failed to fetch" whenever the till was offline.
--
-- They now queue a generic `list` op (payload carries the target table) and
-- are cached in Dexie, so Settings opens and edits without a network.
--
-- The function body below is sync_apply_op_v3 from 20261205091000 with one new
-- list branch plus the extra pull tables; every other entity is unchanged.
--
-- Safe to run more than once.
-- ============================================================================

-- ── 2. Push: catalogue entities ────────────────────────────────────────────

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
  v_res jsonb;
  v_table text;
  v_data jsonb;
  v_cols text;
  v_sets text;
BEGIN
  -- -------------------------------------------------------------------------
  -- Restaurant orders + lines (unchanged behaviour)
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

  IF v_entity = 'restaurant_order_item' THEN
    v_id := coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid());

    IF v_op = 'delete' THEN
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

  -- -------------------------------------------------------------------------
  -- Stock movements: ledger update plus optional adjustment history row.
  -- Sales only send the movement; manual adjustments and transfers also send
  -- an "adjustment" object so the Movements tab keeps its history.
  -- -------------------------------------------------------------------------
  IF v_entity = 'stock_movement' THEN
    v_res := public.apply_stock_movement(v_payload || jsonb_build_object('store_id', p_store_id));

    IF v_payload ? 'adjustment' THEN
      INSERT INTO public.stock_adjustments (
        id, store_id, product_id, location_id, quantity_change, resulting_quantity,
        reason_code, notes, reference
      ) VALUES (
        coalesce(NULLIF(v_payload->'adjustment'->>'id', '')::uuid, gen_random_uuid()),
        p_store_id,
        NULLIF(v_payload->>'product_id', '')::uuid,
        NULLIF(v_payload->>'location_id', '')::uuid,
        coalesce((v_payload->'adjustment'->>'quantity_change')::numeric, coalesce((v_payload->>'delta')::numeric, 0)),
        (v_payload->'adjustment'->>'resulting_quantity')::numeric,
        coalesce(NULLIF(v_payload->'adjustment'->>'reason_code', ''), coalesce(NULLIF(v_payload->>'reason', ''), 'other')),
        NULLIF(v_payload->'adjustment'->>'notes', ''),
        NULLIF(v_payload->'adjustment'->>'reference', '')
      )
      ON CONFLICT (id) DO NOTHING;
    END IF;

    RETURN v_res;
  END IF;

  -- -------------------------------------------------------------------------
  -- Generic settings lists (table groups, kitchen displays, courses,
  -- modifier groups, payment methods). Payload carries the target table.
  -- -------------------------------------------------------------------------
  IF v_entity = 'list' THEN
    v_table := v_payload->>'table';

    IF v_table IS NULL OR v_table NOT IN (
      'restaurant_table_groups',
      'restaurant_kitchen_displays',
      'restaurant_courses',
      'restaurant_modifier_groups',
      'restaurant_payment_methods'
    ) THEN
      RETURN jsonb_build_object('status', 'rejected', 'error', 'Unsupported list table');
    END IF;

    v_id := coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid());

    IF v_op = 'delete' THEN
      EXECUTE format('DELETE FROM public.%I WHERE id = $1 AND store_id = $2', v_table)
        USING v_id, p_store_id;
      RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
    END IF;

    -- Only columns the client actually sent, plus the row's identity.
    v_data := (v_payload - 'table') || jsonb_build_object('id', v_id, 'store_id', p_store_id);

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
       ON CONFLICT (id) DO UPDATE SET %s
       WHERE target.store_id = $2
       RETURNING id',
      v_table, v_cols, v_cols, v_table, v_sets
    ) INTO v_id USING v_data, p_store_id;

    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id, 'server_updated_at', now());
  END IF;

  -- -------------------------------------------------------------------------
  -- Departments
  -- -------------------------------------------------------------------------
  IF v_entity = 'department' THEN
    v_id := coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid());

    IF v_op = 'delete' THEN
      DELETE FROM public.departments WHERE id = v_id AND store_id = p_store_id;
      RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
    END IF;

    INSERT INTO public.departments (id, store_id, name)
    VALUES (
      v_id,
      p_store_id,
      coalesce(NULLIF(v_payload->>'name', ''), 'Department')
    )
    ON CONFLICT (id) DO UPDATE SET
      name = excluded.name,
      updated_at = now()
    WHERE public.departments.store_id = p_store_id;

    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id, 'server_updated_at', now());
  END IF;

  -- -------------------------------------------------------------------------
  -- Menu items
  -- -------------------------------------------------------------------------
  IF v_entity = 'menu_item' THEN
    v_id := coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid());

    IF v_op = 'delete' THEN
      UPDATE public.menu_items
      SET deleted_at = now(), is_available = false, updated_at = now()
      WHERE id = v_id AND store_id = p_store_id;
      RETURN jsonb_build_object('status', 'applied', 'server_id', v_id, 'server_updated_at', now());
    END IF;

    INSERT INTO public.menu_items (
      id, store_id, name, description, price, cost_price, category_id, vat_cat,
      plu, bar_code, image_url, is_available, sort_order, location_id, zra_product_id,
      prep_time_mins, default_course, allergens, calories, created_at, updated_at
    ) VALUES (
      v_id,
      p_store_id,
      coalesce(NULLIF(v_payload->>'name', ''), 'Item'),
      NULLIF(v_payload->>'description', ''),
      coalesce((v_payload->>'price')::numeric, 0),
      coalesce((v_payload->>'cost_price')::numeric, 0),
      NULLIF(v_payload->>'category_id', '')::uuid,
      coalesce(NULLIF(v_payload->>'vat_cat', ''), 'STANDARD_RATED'),
      coalesce(NULLIF(v_payload->>'plu', ''), v_id::text),
      NULLIF(v_payload->>'bar_code', ''),
      NULLIF(v_payload->>'image_url', ''),
      coalesce((v_payload->>'is_available')::boolean, true),
      coalesce((v_payload->>'sort_order')::int, 0),
      NULLIF(v_payload->>'location_id', '')::uuid,
      NULLIF(v_payload->>'zra_product_id', '')::uuid,
      coalesce((v_payload->>'prep_time_mins')::int, 0),
      coalesce(NULLIF(v_payload->>'default_course', ''), 'none'),
      NULLIF(v_payload->>'allergens', ''),
      NULLIF(v_payload->>'calories', '')::int,
      coalesce((v_payload->>'created_at')::timestamptz, now()),
      now()
    )
    ON CONFLICT (id) DO UPDATE SET
      name = excluded.name,
      description = excluded.description,
      price = excluded.price,
      cost_price = excluded.cost_price,
      category_id = excluded.category_id,
      vat_cat = excluded.vat_cat,
      plu = excluded.plu,
      bar_code = CASE WHEN v_payload ? 'bar_code' THEN excluded.bar_code ELSE public.menu_items.bar_code END,
      image_url = CASE WHEN v_payload ? 'image_url' THEN excluded.image_url ELSE public.menu_items.image_url END,
      is_available = excluded.is_available,
      sort_order = excluded.sort_order,
      location_id = excluded.location_id,
      zra_product_id = excluded.zra_product_id,
      prep_time_mins = excluded.prep_time_mins,
      default_course = excluded.default_course,
      allergens = CASE WHEN v_payload ? 'allergens' THEN excluded.allergens ELSE public.menu_items.allergens END,
      calories = CASE WHEN v_payload ? 'calories' THEN excluded.calories ELSE public.menu_items.calories END,
      deleted_at = NULL,
      updated_at = now()
    WHERE public.menu_items.store_id = p_store_id;

    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id, 'server_updated_at', now());
  END IF;

  -- -------------------------------------------------------------------------
  -- Menu categories
  -- -------------------------------------------------------------------------
  IF v_entity = 'menu_category' THEN
    v_id := coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid());

    IF v_op = 'delete' THEN
      UPDATE public.menu_categories
      SET deleted_at = now(), is_active = false, updated_at = now()
      WHERE id = v_id AND store_id = p_store_id;
      RETURN jsonb_build_object('status', 'applied', 'server_id', v_id, 'server_updated_at', now());
    END IF;

    INSERT INTO public.menu_categories (id, store_id, name, sort_order, is_active, location_id, created_at, updated_at)
    VALUES (
      v_id,
      p_store_id,
      coalesce(NULLIF(v_payload->>'name', ''), 'Category'),
      coalesce((v_payload->>'sort_order')::int, 0),
      coalesce((v_payload->>'is_active')::boolean, true),
      NULLIF(v_payload->>'location_id', '')::uuid,
      coalesce((v_payload->>'created_at')::timestamptz, now()),
      now()
    )
    ON CONFLICT (id) DO UPDATE SET
      name = excluded.name,
      sort_order = excluded.sort_order,
      is_active = excluded.is_active,
      location_id = excluded.location_id,
      deleted_at = NULL,
      updated_at = now()
    WHERE public.menu_categories.store_id = p_store_id;

    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id, 'server_updated_at', now());
  END IF;

  -- -------------------------------------------------------------------------
  -- Tables: deletes only (insert/update stay in _v2)
  -- -------------------------------------------------------------------------
  IF v_entity = 'table' AND v_op = 'delete' THEN
    v_id := NULLIF(v_payload->>'id', '')::uuid;
    UPDATE public.restaurant_tables
    SET deleted_at = now(), is_active = false, updated_at = now()
    WHERE id = v_id AND store_id = p_store_id;
    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
  END IF;

  -- -------------------------------------------------------------------------
  -- Products (full row, last-write-wins)
  -- -------------------------------------------------------------------------
  IF v_entity = 'product' THEN
    v_id := coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid());

    IF v_op = 'delete' THEN
      UPDATE public.zra_products
      SET archive = true, deleted_at = now(), updated_at = now()
      WHERE id = v_id AND store_id = p_store_id;
      RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
    END IF;

    IF v_op = 'insert' THEN
      INSERT INTO public.zra_products (
        id, store_id, localid, plu, name, type, vat_cat, selling_incl,
        department, archive, stock_quantity, reorder_point, min_stock, max_stock,
        cost_price, image_url, bar_code, zra_registered, item_status,
        country_of_origin, item_ty_cd, pkg_unit_cd, qty_unit_cd, tax_ty_cd,
        use_yn, environment_id, is_shared
      ) VALUES (
        v_id,
        p_store_id,
        NULLIF(v_payload->>'localid', ''),
        coalesce(NULLIF(v_payload->>'plu', ''), v_id::text),
        coalesce(NULLIF(v_payload->>'name', ''), 'Product'),
        coalesce(NULLIF(v_payload->>'type', ''), 'singleItem'),
        coalesce(NULLIF(v_payload->>'vat_cat', ''), 'STANDARD_RATED'),
        coalesce((v_payload->>'selling_incl')::numeric, 0),
        NULLIF(v_payload->>'department', ''),
        coalesce((v_payload->>'archive')::boolean, false),
        0,
        coalesce((v_payload->>'reorder_point')::numeric, 0),
        coalesce((v_payload->>'min_stock')::numeric, 0),
        coalesce((v_payload->>'max_stock')::numeric, 0),
        coalesce((v_payload->>'cost_price')::numeric, 0),
        NULLIF(v_payload->>'image_url', ''),
        NULLIF(v_payload->>'bar_code', ''),
        coalesce((v_payload->>'zra_registered')::boolean, false),
        coalesce(NULLIF(v_payload->>'item_status', ''), 'PENDING'),
        coalesce(NULLIF(v_payload->>'country_of_origin', ''), 'ZM'),
        coalesce(NULLIF(v_payload->>'item_ty_cd', ''), '2'),
        coalesce(NULLIF(v_payload->>'pkg_unit_cd', ''), 'NT'),
        coalesce(NULLIF(v_payload->>'qty_unit_cd', ''), 'UOS'),
        coalesce(NULLIF(v_payload->>'tax_ty_cd', ''), 'A'),
        coalesce(NULLIF(v_payload->>'use_yn', ''), 'Y'),
        NULLIF(v_payload->>'environment_id', ''),
        coalesce((v_payload->>'is_shared')::boolean, false)
      )
      ON CONFLICT (id) DO UPDATE SET
        plu = excluded.plu,
        name = excluded.name,
        type = excluded.type,
        vat_cat = excluded.vat_cat,
        selling_incl = excluded.selling_incl,
        department = excluded.department,
        archive = excluded.archive,
        reorder_point = excluded.reorder_point,
        min_stock = excluded.min_stock,
        max_stock = excluded.max_stock,
        cost_price = excluded.cost_price,
        bar_code = excluded.bar_code,
        image_url = excluded.image_url,
        zra_registered = excluded.zra_registered,
        item_status = excluded.item_status,
        country_of_origin = excluded.country_of_origin,
        item_ty_cd = excluded.item_ty_cd,
        pkg_unit_cd = excluded.pkg_unit_cd,
        qty_unit_cd = excluded.qty_unit_cd,
        tax_ty_cd = excluded.tax_ty_cd,
        use_yn = excluded.use_yn,
        environment_id = excluded.environment_id,
        is_shared = excluded.is_shared,
        deleted_at = NULL,
        updated_at = now()
      WHERE public.zra_products.store_id = p_store_id;
    ELSE
      UPDATE public.zra_products SET
        plu = CASE WHEN v_payload ? 'plu' THEN coalesce(NULLIF(v_payload->>'plu', ''), plu) ELSE plu END,
        name = coalesce(NULLIF(v_payload->>'name', ''), name),
        type = coalesce(NULLIF(v_payload->>'type', ''), type),
        vat_cat = coalesce(NULLIF(v_payload->>'vat_cat', ''), vat_cat),
        selling_incl = coalesce((v_payload->>'selling_incl')::numeric, selling_incl),
        department = CASE WHEN v_payload ? 'department' THEN NULLIF(v_payload->>'department', '') ELSE department END,
        archive = coalesce((v_payload->>'archive')::boolean, archive),
        reorder_point = coalesce((v_payload->>'reorder_point')::numeric, reorder_point),
        min_stock = coalesce((v_payload->>'min_stock')::numeric, min_stock),
        max_stock = coalesce((v_payload->>'max_stock')::numeric, max_stock),
        cost_price = coalesce((v_payload->>'cost_price')::numeric, cost_price),
        bar_code = CASE WHEN v_payload ? 'bar_code' THEN NULLIF(v_payload->>'bar_code', '') ELSE bar_code END,
        image_url = CASE WHEN v_payload ? 'image_url' THEN NULLIF(v_payload->>'image_url', '') ELSE image_url END,
        zra_registered = coalesce((v_payload->>'zra_registered')::boolean, zra_registered),
        item_status = coalesce(NULLIF(v_payload->>'item_status', ''), item_status),
        country_of_origin = coalesce(NULLIF(v_payload->>'country_of_origin', ''), country_of_origin),
        item_ty_cd = coalesce(NULLIF(v_payload->>'item_ty_cd', ''), item_ty_cd),
        pkg_unit_cd = coalesce(NULLIF(v_payload->>'pkg_unit_cd', ''), pkg_unit_cd),
        qty_unit_cd = coalesce(NULLIF(v_payload->>'qty_unit_cd', ''), qty_unit_cd),
        tax_ty_cd = coalesce(NULLIF(v_payload->>'tax_ty_cd', ''), tax_ty_cd),
        use_yn = coalesce(NULLIF(v_payload->>'use_yn', ''), use_yn),
        environment_id = CASE WHEN v_payload ? 'environment_id' THEN NULLIF(v_payload->>'environment_id', '') ELSE environment_id END,
        is_shared = coalesce((v_payload->>'is_shared')::boolean, is_shared),
        deleted_at = NULL,
        updated_at = now()
      WHERE id = v_id AND store_id = p_store_id;
    END IF;

    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id, 'server_updated_at', now());
  END IF;

  -- Everything else keeps the exact previous behaviour.
  RETURN public.sync_apply_op_v2(p_op, p_store_id, p_device_id);
END;
$$;

-- ── 3. Pull: expose departments ───────────────────────────────────────────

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
    'departments',
    'restaurant_table_groups',
    'restaurant_kitchen_displays',
    'restaurant_courses',
    'restaurant_modifier_groups',
    'restaurant_payment_methods',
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
    'departments',
    'restaurant_table_groups',
    'restaurant_kitchen_displays',
    'restaurant_courses',
    'restaurant_modifier_groups',
    'restaurant_payment_methods',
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

GRANT EXECUTE ON FUNCTION public.sync_push(uuid, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sync_pull(uuid, jsonb, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sync_pull_table(uuid, text, timestamptz, uuid, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sync_apply_op_v3(jsonb, uuid, text) TO authenticated;
