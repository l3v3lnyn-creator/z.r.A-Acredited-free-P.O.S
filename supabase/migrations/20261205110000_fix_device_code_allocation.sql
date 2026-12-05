-- ============================================================================
-- Fix device code allocation (register_device)
-- ============================================================================
-- Bug: register_device built the next code with lpad(v_n::text, 2, '0').
-- Postgres lpad() TRUNCATES when the input is longer than the target width, so
-- once a store had 99 devices the next candidate was:
--
--     v_n = 100  ->  lpad('100', 2, '0') = '10'  ->  'T10'
--
-- 'T10' already existed, so the WHILE loop recomputed the same value forever
-- until the statement timeout. The client then silently fell back to its
-- cached default code 'T01', and the next sale reused receipt number
-- T01-000001 - colliding with an old invoice and leaving the sale unsynced.
--
-- Fix:
--   * derive the next number from the highest existing numeric suffix
--     (max + 1 is always free, so no unbounded walk);
--   * pad without ever truncating;
--   * retry a few times on a concurrent unique violation, and return the
--     existing row when the same device was registered twice.
-- ============================================================================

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
  v_existing text;
  v_n int;
  v_attempt int := 0;
BEGIN
  IF NOT public.is_store_member(p_store_id) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  LOOP
    v_attempt := v_attempt + 1;

    -- Someone (or a concurrent request) may already have registered this
    -- installation; reuse that code instead of allocating another.
    SELECT device_code INTO v_existing
    FROM public.pos_devices
    WHERE store_id = p_store_id AND device_id = p_device_id;

    IF v_existing IS NOT NULL THEN
      UPDATE public.pos_devices
      SET last_seen_at = now(),
          label = coalesce(p_label, label)
      WHERE store_id = p_store_id AND device_id = p_device_id;

      RETURN jsonb_build_object('device_code', v_existing);
    END IF;

    -- Highest numeric suffix + 1. Codes that do not look like T<digits> are
    -- ignored so a manual/custom code can never stall allocation.
    SELECT coalesce(max(substring(device_code from 2)::int), 0) + 1
    INTO v_n
    FROM public.pos_devices
    WHERE store_id = p_store_id
      AND device_code ~ '^T[0-9]+$';

    v_n := coalesce(v_n, 1);
    -- greatest(2, length) pads to two digits but never truncates (unlike a
    -- hard-coded width of 2).
    v_code := 'T' || lpad(v_n::text, greatest(2, length(v_n::text)), '0');

    BEGIN
      INSERT INTO public.pos_devices (store_id, device_id, device_code, label)
      VALUES (p_store_id, p_device_id, v_code, p_label);
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF v_attempt >= 6 THEN
        RAISE EXCEPTION 'Could not allocate a device code for store %', p_store_id;
      END IF;
      -- Small backoff; the next pass recomputes max+1 and will pick the code
      -- the competing request just took.
      PERFORM pg_sleep(0.02 * v_attempt);
    END;
  END LOOP;

  RETURN jsonb_build_object('device_code', v_code);
END;
$$;

GRANT EXECUTE ON FUNCTION public.register_device(uuid, text, text) TO authenticated;
