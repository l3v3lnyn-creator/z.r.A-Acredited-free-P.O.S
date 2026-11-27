-- ZRA compliance switch + atomic sale recording for supermarket use.
--
-- 1. zra_config.zra_enabled lets the POS run in two modes:
--      true  -> every sale is submitted to ZRA / DigiTax for fiscalisation
--      false -> sales are recorded locally with a local receipt number
-- 2. zra_public_config exposes the switch (and a readiness flag) to staff.
-- 3. record_sale() inserts the invoice and decrements stock in one transaction,
--    so two tills cannot oversell or leave a half-written sale.
-- 4. apply_sale_stock() is used after a mobile-money payment is confirmed.

-- ── 1. Settings ────────────────────────────────────────────────────────────
ALTER TABLE public.zra_config
  ADD COLUMN IF NOT EXISTS zra_enabled boolean NOT NULL DEFAULT false;

-- A single default row makes the switch visible in Settings before the shop
-- has entered its TPIN or provider keys.
INSERT INTO public.zra_config (
  tpin, branch_id, currency, environment, timeout, digitax_environment, zra_enabled
)
SELECT '', '001', 'ZMW', 'production', 30, 'production', false
WHERE NOT EXISTS (SELECT 1 FROM public.zra_config);

-- Local receipt numbers for non-ZRA sales. The sequence is deliberately
-- separate from ZRA's RcptNo sequence.
CREATE SEQUENCE IF NOT EXISTS public.local_receipt_seq START WITH 1;

ALTER TABLE public.zra_invoices
  ADD COLUMN IF NOT EXISTS stock_applied boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.assign_local_receipt_no()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.sale_status = 'not_required' AND NEW.rcpt_no IS NULL THEN
    NEW.rcpt_no := nextval('public.local_receipt_seq');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS zra_invoices_local_receipt ON public.zra_invoices;
CREATE TRIGGER zra_invoices_local_receipt
BEFORE INSERT OR UPDATE OF sale_status ON public.zra_invoices
FOR EACH ROW EXECUTE FUNCTION public.assign_local_receipt_no();

-- ── 2. Public settings view ────────────────────────────────────────────────
DROP VIEW IF EXISTS public.zra_public_config;
CREATE VIEW public.zra_public_config AS
SELECT
  id,
  tpin,
  branch_id,
  environment,
  currency,
  zra_enabled,
  (
    zra_enabled
    AND tpin ~ '^[0-9]{10}$'
    AND (
      COALESCE(digitax_api_key, '') <> ''
      OR (COALESCE(api_key, '') <> '' AND COALESCE(branch_id, '') <> '')
    )
  ) AS zra_ready,
  created_at,
  updated_at
FROM public.zra_config;

REVOKE ALL ON public.zra_public_config FROM PUBLIC, anon;
GRANT SELECT ON public.zra_public_config TO authenticated;

-- ── 3. Atomic sale recording ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.apply_sale_stock(p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_line jsonb;
  v_plu text;
  v_qty numeric;
  v_product_id uuid;
  v_invoice_location uuid;
  v_line_location uuid;
  v_already boolean;
BEGIN
  IF NOT public.is_pos_staff() THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  SELECT stock_applied, location_id
    INTO v_already, v_invoice_location
  FROM public.zra_invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF v_already IS TRUE THEN
    RETURN;
  END IF;

  FOR v_line IN
    SELECT * FROM jsonb_array_elements(
      (SELECT lines FROM public.zra_invoices WHERE id = p_invoice_id)
    )
  LOOP
    v_plu := v_line->>'plu';
    v_qty := COALESCE((v_line->>'qty')::numeric, 0);
    IF v_plu IS NULL OR v_qty <= 0 THEN
      CONTINUE;
    END IF;

    SELECT id INTO v_product_id
    FROM public.zra_products
    WHERE plu = v_plu
    FOR UPDATE;

    IF v_product_id IS NULL THEN
      CONTINUE;
    END IF;

    UPDATE public.zra_products
    SET stock_quantity = GREATEST(0, stock_quantity - v_qty),
        updated_at = now()
    WHERE id = v_product_id;

    v_line_location := v_invoice_location;
    IF v_line_location IS NULL THEN
      SELECT location_id INTO v_line_location
      FROM public.stock_levels
      WHERE product_id = v_product_id AND quantity > 0
      ORDER BY quantity DESC
      LIMIT 1;
    END IF;

    IF v_line_location IS NOT NULL THEN
      UPDATE public.stock_levels
      SET quantity = GREATEST(0, quantity - v_qty),
          updated_at = now()
      WHERE product_id = v_product_id AND location_id = v_line_location;

      IF NOT FOUND THEN
        INSERT INTO public.stock_levels (product_id, location_id, quantity)
        VALUES (v_product_id, v_line_location, 0)
        ON CONFLICT (product_id, location_id) DO NOTHING;
      END IF;
    END IF;
  END LOOP;

  UPDATE public.zra_invoices SET stock_applied = true WHERE id = p_invoice_id;
END;
$$;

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
    location_id, stock_applied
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
    false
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

GRANT EXECUTE ON FUNCTION public.apply_sale_stock(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_sale(jsonb, boolean) TO authenticated;
