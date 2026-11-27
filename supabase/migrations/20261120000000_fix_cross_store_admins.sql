-- Fix cross-store admin visibility: removes non-owner members from all stores,
-- ensures the store owner is an active admin, and sets their profile accordingly.
-- Run this in the Supabase SQL Editor once to reset the database to a clean state.

-- ---------------------------------------------------------------------------
-- 1. Remove non-owner members from every store (keeps only owner as admin).
--    Any previously invited staff are removed; they can be re-added later.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT id, owner_id FROM public.stores LOOP
    -- Delete any store_members row for this store where user_id is not the owner
    DELETE FROM public.store_members
    WHERE store_id = r.id
      AND user_id != r.owner_id;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. For each store, ensure the owner is an active admin in store_members.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT s.id, s.owner_id FROM public.stores s LOOP
    -- If the owner is not already a member, insert them as admin
    INSERT INTO public.store_members (store_id, user_id, role, is_active)
    VALUES (r.id, r.owner_id, 'admin', true)
    ON CONFLICT (store_id, user_id)
    DO UPDATE SET role = 'admin', is_active = true, updated_at = now();

    -- Ensure the owner's profile role is 'admin'
    UPDATE public.user_profiles
    SET role = 'admin', updated_at = now()
    WHERE id = r.owner_id;

    -- Optionally set their profile's active_store_id to this store
    -- (keeps the last store they owned; if they own multiple, stays as-is)
    UPDATE public.user_profiles
    SET active_store_id = r.id, updated_at = now()
    WHERE id = r.owner_id
      AND active_store_id IS NULL;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Backfill: for any user_profiles missing active_store_id, point them
--     to a store where they are an active admin. If none, leave as NULL.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT id, email FROM public.user_profiles WHERE active_store_id IS NULL LOOP
    -- Find any store where this user is an active admin
    UPDATE public.user_profiles
    SET active_store_id = (
      SELECT store_id FROM public.store_members
      WHERE user_id = r.id AND role = 'admin' AND is_active = true
      ORDER BY created_at DESC
      LIMIT 1
    )
    WHERE id = r.id
      AND NOT EXISTS (
        SELECT 1 FROM public.store_members
        WHERE user_id = r.id AND role = 'admin' AND is_active = true
      );
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Grant explicit permissions so the frontend can call RPCs
-- ---------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.current_store_id() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.set_active_store(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_store(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_user_profile() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_store_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_store_admin(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_store_staff(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Clean up any profiles with role != admin who have admin memberships
-- ---------------------------------------------------------------------------
UPDATE public.user_profiles
SET role = 'admin'
WHERE id IN (SELECT user_id FROM store_members WHERE role = 'admin');

-- ---------------------------------------------------------------------------
-- Done. Run: npm run dev (or refresh browser) to pick up the changes.
-- ---------------------------------------------------------------------------