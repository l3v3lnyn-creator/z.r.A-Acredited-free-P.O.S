-- Fix create_store, set_active_store, and user_management permissions
-- This ensures that when a store is created, the user's active_store_id and store_members role
-- are set correctly in a single transaction, and RLS policies evaluate caller permissions properly.

-- 1. Ensure current_store_id helper is fast and reliable
CREATE OR REPLACE FUNCTION public.current_store_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT active_store_id FROM public.user_profiles WHERE id = auth.uid();
$$;

-- 2. Update set_active_store to set search_path safely and return store_id
CREATE OR REPLACE FUNCTION public.set_active_store(p_store_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.store_members
    WHERE store_id = p_store_id
      AND user_id = auth.uid()
      AND is_active = true
  ) THEN
    RAISE EXCEPTION 'You are not an active member of this store';
  END IF;

  UPDATE public.user_profiles
  SET active_store_id = p_store_id,
      updated_at = now()
  WHERE id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile not found';
  END IF;

  RETURN p_store_id;
END;
$$;

-- 3. Robust create_store function that guarantees active_store_id + admin store_members row
CREATE OR REPLACE FUNCTION public.create_store(
  p_name text,
  p_currency_code text DEFAULT 'ZMW',
  p_currency_symbol text DEFAULT 'K'
)
RETURNS public.stores
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_store public.stores;
  v_slug text;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_name IS NULL OR trim(p_name) = '' THEN
    RAISE EXCEPTION 'Store name is required';
  END IF;

  PERFORM public.ensure_user_profile();

  v_slug := trim(both '-' from lower(regexp_replace(trim(p_name), '[^a-zA-Z0-9]+', '-', 'g')));
  IF v_slug = '' THEN
    v_slug := 'store';
  END IF;
  v_slug := v_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);

  INSERT INTO public.stores (name, slug, owner_id, currency_code, currency_symbol)
  VALUES (
    trim(p_name),
    v_slug,
    v_user,
    coalesce(nullif(p_currency_code, ''), 'ZMW'),
    coalesce(nullif(p_currency_symbol, ''), 'K')
  )
  RETURNING * INTO v_store;

  -- Add caller as admin in store_members
  INSERT INTO public.store_members (store_id, user_id, role, is_active)
  VALUES (v_store.id, v_user, 'admin', true)
  ON CONFLICT (store_id, user_id)
  DO UPDATE SET role = 'admin', is_active = true, updated_at = now();

  -- Immediately update caller profile active_store_id and role
  UPDATE public.user_profiles
  SET active_store_id = v_store.id,
      role = 'admin',
      updated_at = now()
  WHERE id = v_user;

  PERFORM public.seed_store_defaults(v_store.id, v_store.name, v_store.currency_code, v_store.currency_symbol);

  RETURN v_store;
END;
$$;

-- 4. Grant explicit execute permissions on RPCs to authenticated role
GRANT EXECUTE ON FUNCTION public.current_store_id() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.set_active_store(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_store(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_user_profile() TO authenticated;

-- 5. Backfill any existing user profiles missing active_store_id or admin membership
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT id FROM public.user_profiles WHERE active_store_id IS NULL LOOP
    UPDATE public.user_profiles
    SET active_store_id = (
      SELECT store_id FROM public.store_members WHERE user_id = r.id AND is_active = true ORDER BY created_at LIMIT 1
    )
    WHERE id = r.id;
  END LOOP;
END;
$$;
