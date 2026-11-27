-- ---------------------------------------------------------------------------
-- Offline mode + automatic sync
-- ---------------------------------------------------------------------------
-- Adds everything the local-first client needs:
--   * updated_at / deleted_at columns + triggers (sync cursors, soft deletes)
--   * idempotency: unique (store_id, localid) + sync_ops ledger
--   * device-scoped receipt numbers (pos_devices, receipt_blocks)
--   * stock movement ledger (append-only, conflict free)
--   * sale_payments audit rows for credit settlement
--   * sync_push() / sync_pull() RPCs
--
-- Safe to run more than once.
-- ---------------------------------------------------------------------------

-- ── 1. updated_at / deleted_at plumbing ────────────────────────────────────

CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  t text;
  v_tables text[] := array[
    'zra_products',
    'menu_categories',
    'menu_items',
    'restaurant_tables',
    'inventory_locations',
    'stock_levels',
    'customers',
    'zra_invoices',
    'cash_transactions',
    'company_settings',
    'other_settings',
    'printer_settings',
    'zra_config',
    'stores',
    'store_members'
  ];
  v_soft text[] := array[
    'zra_products',
    'menu_categories',
    'menu_items',
    'restaurant_tables',
    'inventory_locations',
    'customers'
  ];
BEGIN
  FOREACH t IN ARRAY v_tables LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables
               WHERE table_schema = 'public' AND table_name = t) THEN
      EXECUTE format('alter table public.%I add column if not exists updated_at timestamptz not null default now()', t);
      EXECUTE format('drop trigger if exists trg_touch_%I on public.%I', t, t);
      EXECUTE format('create trigger trg_touch_%I before update on public.%I for each row execute function public.touch_updated_at()', t, t);
    END IF;
  END LOOP;

  FOREACH t IN ARRAY v_soft LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables
               WHERE table_schema = 'public' AND table_name = t) THEN
      EXECUTE format('alter table public.%I add column if not exists deleted_at timestamptz', t);
    END IF;
  END LOOP;
END;
$$;

-- ── 2. Invoice identity, receipt numbers, pay-later fields ────────────────

ALTER TABLE public.zra_invoices ADD COLUMN IF NOT EXISTS local_receipt_no text;
ALTER TABLE public.zra_invoices ADD COLUMN IF NOT EXISTS sync_state text NOT NULL DEFAULT 'synced';
ALTER TABLE public.zra_invoices ADD COLUMN IF NOT EXISTS receipt_note text;
ALTER TABLE public.zra_invoices ADD COLUMN IF NOT EXISTS device_id text;
ALTER TABLE public.zra_invoices ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

-- The DigiTax migration created customer_id as text. Do not touch it: add a
-- separate POS customer reference so both integrations can coexist.
ALTER TABLE public.zra_invoices ADD COLUMN IF NOT EXISTS pos_customer_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'zra_invoices_pos_customer_fk'
  ) THEN
    ALTER TABLE public.zra_invoices
      ADD CONSTRAINT zra_invoices_pos_customer_fk
      FOREIGN KEY (pos_customer_id) REFERENCES public.customers(id) ON DELETE SET NULL;
  END IF;
END;
$$;

-- Unique idempotency key. If historical duplicates exist we fall back to a
-- plain index rather than failing the whole migration.
DO $$
BEGIN
  BEGIN
    CREATE UNIQUE INDEX IF NOT EXISTS zra_invoices_store_localid_key
      ON public.zra_invoices (store_id, localid)
      WHERE localid IS NOT NULL;
  EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'Duplicate localids found; creating non-unique index instead';
    CREATE INDEX IF NOT EXISTS zra_invoices_store_localid_idx
      ON public.zra_invoices (store_id, localid);
  END;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS zra_invoices_store_local_receipt_key
  ON public.zra_invoices (store_id, local_receipt_no)
  WHERE local_receipt_no IS NOT NULL;

-- Cursor indexes: pull queries use (updated_at, id) keyset pagination.
CREATE INDEX IF NOT EXISTS zra_invoices_store_updated_idx ON public.zra_invoices (store_id, updated_at, id);
CREATE INDEX IF NOT EXISTS zra_products_store_updated_idx ON public.zra_products (store_id, updated_at, id);
CREATE INDEX IF NOT EXISTS customers_store_updated_idx ON public.customers (store_id, updated_at, id);
CREATE INDEX IF NOT EXISTS menu_items_store_updated_idx ON public.menu_items (store_id, updated_at, id);
CREATE INDEX IF NOT EXISTS menu_categories_store_updated_idx ON public.menu_categories (store_id, updated_at, id);
CREATE INDEX IF NOT EXISTS restaurant_tables_store_updated_idx ON public.restaurant_tables (store_id, updated_at, id);

-- Customers need the same soft-delete / timestamp treatment as catalog rows.
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS address text;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS notes text;

-- ── 3. Idempotency ledger ─────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.sync_ops (
  op_id uuid PRIMARY KEY,
  store_id uuid NOT NULL,
  device_id text NOT NULL,
  entity text NOT NULL,
  entity_id text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  result jsonb
);

CREATE INDEX IF NOT EXISTS sync_ops_store_applied_idx ON public.sync_ops (store_id, applied_at);

-- ── 4. Device registry + receipt number blocks ────────────────────────────

CREATE TABLE IF NOT EXISTS public.pos_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  device_id text NOT NULL,
  device_code text NOT NULL,
  label text,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, device_id),
  UNIQUE (store_id, device_code)
);

CREATE TABLE IF NOT EXISTS public.receipt_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  device_code text NOT NULL,
  start_no bigint NOT NULL,
  end_no bigint NOT NULL,
  next_no bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS receipt_blocks_store_idx ON public.receipt_blocks (store_id, device_code);

CREATE OR REPLACE FUNCTION public.register_device(
  p_store_id uuid,
  p_device_id text,
  p_label text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_code text;
  v_n int;
BEGIN
  IF NOT public.is_store_member(p_store_id) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  SELECT device_code INTO v_code
  FROM public.pos_devices
  WHERE store_id = p_store_id AND device_id = p_device_id;

  IF v_code IS NULL THEN
    SELECT count(*) + 1 INTO v_n FROM public.pos_devices WHERE store_id = p_store_id;
    v_code := 'T' || lpad(v_n::text, 2, '0');

    -- Extremely unlikely collision after deletions; walk forward until free.
    WHILE EXISTS (SELECT 1 FROM public.pos_devices WHERE store_id = p_store_id AND device_code = v_code) LOOP
      v_n := v_n + 1;
      v_code := 'T' || lpad(v_n::text, 2, '0');
    END LOOP;

    INSERT INTO public.pos_devices (store_id, device_id, device_code, label)
    VALUES (p_store_id, p_device_id, v_code, p_label);
  ELSE
    UPDATE public.pos_devices
    SET last_seen_at = now(),
        label = coalesce(p_label, label)
    WHERE store_id = p_store_id AND device_id = p_device_id;
  END IF;

  RETURN jsonb_build_object('device_code', v_code);
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_receipt_block(
  p_store_id uuid,
  p_device_code text,
  p_size int DEFAULT 500
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_start bigint;
  v_size int := greatest(1, least(coalesce(p_size, 500), 10000));
BEGIN
  IF NOT public.is_store_member(p_store_id) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  SELECT coalesce(max(end_no), 0) + 1 INTO v_start
  FROM public.receipt_blocks
  WHERE store_id = p_store_id;

  INSERT INTO public.receipt_blocks (store_id, device_code, start_no, end_no, next_no)
  VALUES (p_store_id, p_device_code, v_start, v_start + v_size - 1, v_start);

  RETURN jsonb_build_object(
    'start_no', v_start,
    'end_no', v_start + v_size - 1,
    'next_no', v_start
  );
END;
$$;

-- ── 5. Stock movement ledger ──────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.stock_movements (
  id uuid PRIMARY KEY,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  location_id uuid,
  delta numeric NOT NULL,
  reason text NOT NULL DEFAULT 'sale',
  invoice_localid text,
  device_id text,
  applied boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS stock_movements_store_idx ON public.stock_movements (store_id, created_at);
CREATE INDEX IF NOT EXISTS stock_movements_product_idx ON public.stock_movements (product_id);

ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS stock_movements_select ON public.stock_movements;
CREATE POLICY stock_movements_select ON public.stock_movements
  FOR SELECT TO authenticated USING (store_id = public.current_store_id() AND public.is_store_member(store_id));

GRANT SELECT ON public.stock_movements TO authenticated;

CREATE OR REPLACE FUNCTION public.apply_stock_movement(p_movement jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  -- Op-level idempotency is enforced by sync_ops.op_id, so a generated movement
  -- id is safe even for legacy payloads that omitted it.
  v_id uuid := coalesce(NULLIF(p_movement->>'id', '')::uuid, gen_random_uuid());
  v_store uuid := (p_movement->>'store_id')::uuid;
  v_product uuid := (p_movement->>'product_id')::uuid;
  v_location uuid := NULLIF(p_movement->>'location_id', '')::uuid;
  v_delta numeric := coalesce((p_movement->>'delta')::numeric, 0);
  v_reason text := coalesce(p_movement->>'reason', 'sale');
  v_localid text := NULLIF(p_movement->>'invoice_localid', '');
  v_device text := NULLIF(p_movement->>'device_id', '');
  v_applied boolean;
  v_qty numeric;
BEGIN
  IF NOT public.is_store_member(v_store) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  SELECT applied INTO v_applied FROM public.stock_movements WHERE id = v_id;
  IF v_applied IS TRUE THEN
    RETURN jsonb_build_object('status', 'duplicate', 'movement_id', v_id);
  END IF;

  INSERT INTO public.stock_movements (id, store_id, product_id, location_id, delta, reason, invoice_localid, device_id, applied)
  VALUES (v_id, v_store, v_product, v_location, v_delta, v_reason, v_localid, v_device, false)
  ON CONFLICT (id) DO NOTHING;

  UPDATE public.zra_products
  SET stock_quantity = stock_quantity + v_delta,
      updated_at = now()
  WHERE id = v_product AND store_id = v_store;

  IF v_location IS NOT NULL THEN
    INSERT INTO public.stock_levels (product_id, location_id, quantity)
    VALUES (v_product, v_location, v_delta)
    ON CONFLICT (product_id, location_id)
    DO UPDATE SET quantity = public.stock_levels.quantity + EXCLUDED.quantity,
                  updated_at = now();
  END IF;

  UPDATE public.stock_movements SET applied = true WHERE id = v_id;

  SELECT stock_quantity INTO v_qty FROM public.zra_products WHERE id = v_product;

  RETURN jsonb_build_object(
    'status', 'applied',
    'movement_id', v_id,
    'stock_quantity', v_qty,
    'negative_stock', (v_qty < 0)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.apply_stock_movement(jsonb) TO authenticated;

-- ── 6. Sale payments (credit settlement audit) ────────────────────────────

CREATE TABLE IF NOT EXISTS public.sale_payments (
  id uuid PRIMARY KEY,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  invoice_id uuid REFERENCES public.zra_invoices(id) ON DELETE CASCADE,
  invoice_localid text,
  amount numeric NOT NULL,
  method text NOT NULL DEFAULT 'cash',
  device_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sale_payments_store_idx ON public.sale_payments (store_id, created_at);

ALTER TABLE public.sale_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sale_payments_select ON public.sale_payments;
CREATE POLICY sale_payments_select ON public.sale_payments
  FOR SELECT TO authenticated USING (store_id = public.current_store_id() AND public.is_store_member(store_id));

GRANT SELECT ON public.sale_payments TO authenticated;

-- ── 7. record_sale: accept pay-later + client identity ────────────────────

CREATE OR REPLACE FUNCTION public.record_sale(
  p_invoice jsonb,
  p_decrement_stock boolean DEFAULT true
)
RETURNS TABLE(invoice_id uuid, rcpt_no integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invoice_id uuid;
  v_rcpt_no integer;
BEGIN
  IF NOT public.is_pos_staff() THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  INSERT INTO public.zra_invoices AS zi (
    localid, tpin, user_name, lines, refund, processed, sale_status, kind,
    sales_type, tot_item_cnt, tot_taxbl_amt, tot_tax_amt, tot_amt,
    location_id, stock_applied,
    payment_status, balance_due, pos_customer_id, local_receipt_no,
    receipt_note, sync_state
  ) VALUES (
    p_invoice->>'localid',
    COALESCE(p_invoice->>'tpin', ''),
    COALESCE(p_invoice->>'user_name', 'system'),
    COALESCE(p_invoice->'lines', '[]'::jsonb),
    COALESCE((p_invoice->>'refund')::boolean, false),
    COALESCE((p_invoice->>'processed')::boolean, false),
    COALESCE(p_invoice->>'sale_status', 'pending'),
    COALESCE(p_invoice->>'kind', 'NORMAL'),
    COALESCE(p_invoice->>'sales_type', 'N'),
    COALESCE((p_invoice->>'tot_item_cnt')::integer, 0),
    COALESCE((p_invoice->>'tot_taxbl_amt')::numeric, 0),
    COALESCE((p_invoice->>'tot_tax_amt')::numeric, 0),
    COALESCE((p_invoice->>'tot_amt')::numeric, 0),
    NULLIF(p_invoice->>'location_id', '')::uuid,
    false,
    COALESCE(p_invoice->>'payment_status', 'paid'),
    COALESCE((p_invoice->>'balance_due')::numeric, 0),
    NULLIF(p_invoice->>'pos_customer_id', '')::uuid,
    NULLIF(p_invoice->>'local_receipt_no', ''),
    NULLIF(p_invoice->>'receipt_note', ''),
    'synced'
  )
  RETURNING zi.id, zi.rcpt_no INTO v_invoice_id, v_rcpt_no;

  IF p_decrement_stock THEN
    PERFORM public.apply_sale_stock(v_invoice_id);
    SELECT zi.rcpt_no INTO v_rcpt_no
    FROM public.zra_invoices zi
    WHERE zi.id = v_invoice_id;
  END IF;

  RETURN QUERY SELECT v_invoice_id, v_rcpt_no;
END;
$$;

-- ── 8. sync_push ──────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.sync_apply_op(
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
  v_localid text;
  v_rows int := 0;
  v_status text := 'applied';
  v_updated timestamptz;
BEGIN
  IF v_entity = 'invoice' THEN
    IF v_op = 'delete' THEN
      UPDATE public.zra_invoices
      SET deleted_at = now(), updated_at = now()
      WHERE store_id = p_store_id
        AND (
          (NULLIF(v_payload->>'id', '') IS NOT NULL AND id = NULLIF(v_payload->>'id', '')::uuid)
          OR (NULLIF(v_payload->>'localid', '') IS NOT NULL AND localid = v_payload->>'localid')
        );
      RETURN jsonb_build_object('status', 'applied');
    END IF;

    IF v_op = 'update' THEN
      UPDATE public.zra_invoices
      SET user_name = coalesce(NULLIF(v_payload->>'user_name', ''), user_name),
          receipt_note = CASE WHEN v_payload ? 'receipt_note' THEN v_payload->>'receipt_note' ELSE receipt_note END,
          updated_at = now()
      WHERE store_id = p_store_id
        AND (
          (NULLIF(v_payload->>'id', '') IS NOT NULL AND id = NULLIF(v_payload->>'id', '')::uuid)
          OR (NULLIF(v_payload->>'localid', '') IS NOT NULL AND localid = v_payload->>'localid')
        );
      RETURN jsonb_build_object('status', 'applied');
    END IF;

    v_localid := NULLIF(v_payload->>'localid', '');
    IF v_localid IS NULL THEN
      RETURN jsonb_build_object('status', 'rejected', 'error', 'invoice.localid is required');
    END IF;

    INSERT INTO public.zra_invoices (
      id, store_id, localid, tpin, user_name, lines, refund, processed,
      sale_status, kind, sales_type, tot_item_cnt, tot_taxbl_amt, tot_tax_amt,
      tot_amt, location_id, stock_applied, payment_status, balance_due,
      pos_customer_id, local_receipt_no, receipt_note, device_id, sync_state,
      created_at
    ) VALUES (
      coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid()),
      p_store_id,
      v_localid,
      coalesce(v_payload->>'tpin', ''),
      coalesce(v_payload->>'user_name', 'system'),
      coalesce(v_payload->'lines', '[]'::jsonb),
      coalesce((v_payload->>'refund')::boolean, false),
      coalesce((v_payload->>'processed')::boolean, false),
      coalesce(v_payload->>'sale_status', 'not_required'),
      coalesce(v_payload->>'kind', 'NORMAL'),
      coalesce(v_payload->>'sales_type', 'N'),
      coalesce((v_payload->>'tot_item_cnt')::integer, 0),
      coalesce((v_payload->>'tot_taxbl_amt')::numeric, 0),
      coalesce((v_payload->>'tot_tax_amt')::numeric, 0),
      coalesce((v_payload->>'tot_amt')::numeric, 0),
      NULLIF(v_payload->>'location_id', '')::uuid,
      true,
      coalesce(v_payload->>'payment_status', 'paid'),
      coalesce((v_payload->>'balance_due')::numeric, 0),
      NULLIF(v_payload->>'pos_customer_id', '')::uuid,
      NULLIF(v_payload->>'local_receipt_no', ''),
      NULLIF(v_payload->>'receipt_note', ''),
      p_device_id,
      'synced',
      coalesce((v_payload->>'created_at_client')::timestamptz, now())
    )
    ON CONFLICT (store_id, localid) WHERE localid IS NOT NULL DO NOTHING
    RETURNING id, updated_at INTO v_id, v_updated;

    IF v_id IS NULL THEN
      SELECT id, updated_at INTO v_id, v_updated
      FROM public.zra_invoices
      WHERE store_id = p_store_id AND localid = v_localid;
      v_status := 'duplicate';
    END IF;

    RETURN jsonb_build_object('status', v_status, 'server_id', v_id, 'server_updated_at', v_updated);
  END IF;

  IF v_entity = 'payment' THEN
    v_id := coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid());

    INSERT INTO public.sale_payments (id, store_id, invoice_id, invoice_localid, amount, method, device_id, created_at)
    VALUES (
      v_id, p_store_id,
      NULLIF(v_payload->>'invoice_id', '')::uuid,
      NULLIF(v_payload->>'invoice_localid', ''),
      coalesce((v_payload->>'amount')::numeric, 0),
      coalesce(v_payload->>'method', 'cash'),
      p_device_id,
      coalesce((v_payload->>'created_at_client')::timestamptz, now())
    )
    ON CONFLICT (id) DO NOTHING;

    -- adjust_balance=false records the money taken at sale time without
    -- touching balance_due (the invoice already carries the final balance).
    IF coalesce((v_payload->>'adjust_balance')::boolean, true) THEN
      UPDATE public.zra_invoices zi
      SET balance_due = greatest(0, coalesce(zi.balance_due, 0) - coalesce((v_payload->>'amount')::numeric, 0)),
          payment_status = CASE
            WHEN greatest(0, coalesce(zi.balance_due, 0) - coalesce((v_payload->>'amount')::numeric, 0)) <= 0 THEN 'paid'
            ELSE 'credit'
          END,
          updated_at = now()
      WHERE zi.store_id = p_store_id
        AND (
          (NULLIF(v_payload->>'invoice_id', '') IS NOT NULL AND zi.id = NULLIF(v_payload->>'invoice_id', '')::uuid)
          OR (NULLIF(v_payload->>'invoice_localid', '') IS NOT NULL AND zi.localid = v_payload->>'invoice_localid')
        );
    END IF;

    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
  END IF;

  IF v_entity = 'stock_movement' THEN
    RETURN public.apply_stock_movement(v_payload || jsonb_build_object('store_id', p_store_id));
  END IF;

  IF v_entity = 'customer' THEN
    v_id := coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid());

    IF v_op = 'delete' THEN
      UPDATE public.customers SET deleted_at = now(), updated_at = now()
      WHERE id = v_id AND store_id = p_store_id;
      RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
    END IF;

    INSERT INTO public.customers (id, store_id, name, phone, email, address, notes, balance)
    VALUES (
      v_id, p_store_id,
      coalesce(v_payload->>'name', 'Customer'),
      NULLIF(v_payload->>'phone', ''),
      NULLIF(v_payload->>'email', ''),
      NULLIF(v_payload->>'address', ''),
      NULLIF(v_payload->>'notes', ''),
      coalesce((v_payload->>'balance')::numeric, 0)
    )
    ON CONFLICT (id) DO UPDATE SET
      name = excluded.name,
      phone = excluded.phone,
      email = excluded.email,
      address = excluded.address,
      notes = excluded.notes,
      deleted_at = NULL,
      updated_at = now()
    WHERE public.customers.store_id = p_store_id;

    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
  END IF;

  IF v_entity = 'product' THEN
    v_id := NULLIF(v_payload->>'id', '')::uuid;

    IF v_op = 'delete' THEN
      UPDATE public.zra_products SET archive = true, deleted_at = now(), updated_at = now()
      WHERE id = v_id AND store_id = p_store_id;
      RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
    END IF;

    IF v_op = 'insert' THEN
      INSERT INTO public.zra_products (
        id, store_id, localid, plu, name, type, vat_cat, selling_incl,
        department, archive, stock_quantity, reorder_point, min_stock, max_stock,
        cost_price, image_url
      ) VALUES (
        v_id, p_store_id,
        NULLIF(v_payload->>'localid', ''),
        coalesce(v_payload->>'plu', v_id::text),
        coalesce(v_payload->>'name', 'Product'),
        coalesce(v_payload->>'type', 'goods'),
        coalesce(v_payload->>'vat_cat', 'STANDARD_RATED'),
        coalesce((v_payload->>'selling_incl')::numeric, 0),
        NULLIF(v_payload->>'department', ''),
        coalesce((v_payload->>'archive')::boolean, false),
        coalesce((v_payload->>'stock_quantity')::numeric, 0),
        coalesce((v_payload->>'reorder_point')::numeric, 0),
        coalesce((v_payload->>'min_stock')::numeric, 0),
        coalesce((v_payload->>'max_stock')::numeric, 0),
        coalesce((v_payload->>'cost_price')::numeric, 0),
        NULLIF(v_payload->>'image_url', '')
      )
      ON CONFLICT (id) DO UPDATE SET
        name = excluded.name,
        selling_incl = excluded.selling_incl,
        vat_cat = excluded.vat_cat,
        department = excluded.department,
        archive = excluded.archive,
        cost_price = excluded.cost_price,
        image_url = excluded.image_url,
        updated_at = now()
      WHERE public.zra_products.store_id = p_store_id;

      RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
    END IF;

    UPDATE public.zra_products SET
      name = coalesce(v_payload->>'name', name),
      selling_incl = coalesce((v_payload->>'selling_incl')::numeric, selling_incl),
      vat_cat = coalesce(v_payload->>'vat_cat', vat_cat),
      department = CASE WHEN v_payload ? 'department' THEN NULLIF(v_payload->>'department', '') ELSE department END,
      archive = coalesce((v_payload->>'archive')::boolean, archive),
      cost_price = coalesce((v_payload->>'cost_price')::numeric, cost_price),
      image_url = CASE WHEN v_payload ? 'image_url' THEN NULLIF(v_payload->>'image_url', '') ELSE image_url END,
      updated_at = now()
    WHERE id = v_id AND store_id = p_store_id
      AND (
        NULLIF(p_op->>'base_updated_at', '') IS NULL
        OR updated_at <= (p_op->>'base_updated_at')::timestamptz
      );
    GET DIAGNOSTICS v_rows = ROW_COUNT;

    IF v_rows = 0 THEN
      RETURN jsonb_build_object('status', 'conflict', 'server_id', v_id, 'error', 'Product changed on the server');
    END IF;
    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
  END IF;

  IF v_entity IN ('menu_item', 'menu_category', 'table', 'cash_tx') THEN
    v_id := coalesce(NULLIF(v_payload->>'id', '')::uuid, gen_random_uuid());

    IF v_entity = 'menu_category' THEN
      INSERT INTO public.menu_categories (id, store_id, name, sort_order, is_active, location_id)
      VALUES (
        v_id, p_store_id,
        coalesce(v_payload->>'name', 'Category'),
        coalesce((v_payload->>'sort_order')::int, 0),
        coalesce((v_payload->>'is_active')::boolean, true),
        NULLIF(v_payload->>'location_id', '')::uuid
      )
      ON CONFLICT (id) DO UPDATE SET
        name = excluded.name,
        sort_order = excluded.sort_order,
        is_active = excluded.is_active,
        updated_at = now()
      WHERE public.menu_categories.store_id = p_store_id;
    ELSIF v_entity = 'menu_item' THEN
      INSERT INTO public.menu_items (
        id, store_id, name, description, price, cost_price, category_id, vat_cat,
        plu, bar_code, image_url, is_available, sort_order, location_id, zra_product_id
      ) VALUES (
        v_id, p_store_id,
        coalesce(v_payload->>'name', 'Item'),
        NULLIF(v_payload->>'description', ''),
        coalesce((v_payload->>'price')::numeric, 0),
        coalesce((v_payload->>'cost_price')::numeric, 0),
        NULLIF(v_payload->>'category_id', '')::uuid,
        coalesce(v_payload->>'vat_cat', 'STANDARD_RATED'),
        coalesce(v_payload->>'plu', v_id::text),
        NULLIF(v_payload->>'bar_code', ''),
        NULLIF(v_payload->>'image_url', ''),
        coalesce((v_payload->>'is_available')::boolean, true),
        coalesce((v_payload->>'sort_order')::int, 0),
        NULLIF(v_payload->>'location_id', '')::uuid,
        NULLIF(v_payload->>'zra_product_id', '')::uuid
      )
      ON CONFLICT (id) DO UPDATE SET
        name = excluded.name,
        description = excluded.description,
        price = excluded.price,
        cost_price = excluded.cost_price,
        category_id = excluded.category_id,
        vat_cat = excluded.vat_cat,
        is_available = excluded.is_available,
        sort_order = excluded.sort_order,
        image_url = excluded.image_url,
        updated_at = now()
      WHERE public.menu_items.store_id = p_store_id;
    ELSIF v_entity = 'table' THEN
      INSERT INTO public.restaurant_tables (id, store_id, table_number, seats, section, status, is_active, location_id)
      VALUES (
        v_id, p_store_id,
        coalesce(v_payload->>'table_number', 'T?'),
        coalesce((v_payload->>'seats')::int, 2),
        NULLIF(v_payload->>'section', ''),
        coalesce(v_payload->>'status', 'available'),
        coalesce((v_payload->>'is_active')::boolean, true),
        NULLIF(v_payload->>'location_id', '')::uuid
      )
      ON CONFLICT (id) DO UPDATE SET
        table_number = excluded.table_number,
        seats = excluded.seats,
        section = excluded.section,
        status = excluded.status,
        is_active = excluded.is_active,
        updated_at = now()
      WHERE public.restaurant_tables.store_id = p_store_id;
    ELSE
      INSERT INTO public.cash_transactions (id, store_id, type, amount, category, description, reference, location_id)
      VALUES (
        v_id, p_store_id,
        coalesce(v_payload->>'type', 'pay_in'),
        coalesce((v_payload->>'amount')::numeric, 0),
        coalesce(v_payload->>'category', 'other'),
        coalesce(v_payload->>'description', ''),
        NULLIF(v_payload->>'reference', ''),
        NULLIF(v_payload->>'location_id', '')::uuid
      )
      ON CONFLICT (id) DO NOTHING;
    END IF;

    RETURN jsonb_build_object('status', 'applied', 'server_id', v_id);
  END IF;

  RETURN jsonb_build_object('status', 'rejected', 'error', 'Unsupported entity: ' || coalesce(v_entity, '(null)'));
END;
$$;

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
      -- Isolate each op in its own subtransaction so one bad op cannot abort
      -- the whole batch; it is reported as "rejected" and the rest continue.
      BEGIN
        v_result := public.sync_apply_op(v_op, p_store_id, p_device_id)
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
GRANT EXECUTE ON FUNCTION public.register_device(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_receipt_block(uuid, text, int) TO authenticated;

-- ── 9. sync_pull ──────────────────────────────────────────────────────────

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

-- ── 10. Receipt edit / soft delete helpers ────────────────────────────────

CREATE OR REPLACE FUNCTION public.update_receipt_meta(
  p_invoice_id uuid,
  p_user_name text DEFAULT NULL,
  p_receipt_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_store uuid;
BEGIN
  SELECT store_id INTO v_store FROM public.zra_invoices WHERE id = p_invoice_id;
  IF v_store IS NULL OR NOT public.is_store_member(v_store) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  UPDATE public.zra_invoices
  SET user_name = coalesce(NULLIF(p_user_name, ''), user_name),
      receipt_note = CASE WHEN p_receipt_note IS NULL THEN receipt_note ELSE p_receipt_note END,
      updated_at = now()
  WHERE id = p_invoice_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.soft_delete_invoice(p_invoice_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_store uuid;
BEGIN
  SELECT store_id INTO v_store FROM public.zra_invoices WHERE id = p_invoice_id;
  IF v_store IS NULL OR NOT public.is_store_admin(v_store) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  UPDATE public.zra_invoices
  SET deleted_at = now(), updated_at = now()
  WHERE id = p_invoice_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.update_receipt_meta(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.soft_delete_invoice(uuid) TO authenticated;
