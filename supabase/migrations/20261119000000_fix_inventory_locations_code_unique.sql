-- Fix: inventory_locations.code must be unique per store, not globally.
-- seed_store_defaults inserts code = 'MAIN' for every new store, which violates
-- the global unique index inventory_locations_code_key.
-- This migration drops the global constraint and adds a store-scoped one.

-- Drop the global unique index on code (if it still exists).
DROP INDEX IF EXISTS public.inventory_locations_code_key;

-- Create a store-scoped unique index so each store can have its own location codes.
CREATE UNIQUE INDEX IF NOT EXISTS inventory_locations_store_code_key
    ON public.inventory_locations (store_id, code);

-- Also make sure the column is NOT NULL so the unique index behaves correctly.
ALTER TABLE public.inventory_locations
    ALTER COLUMN code SET NOT NULL;

-- Ensure RLS is enabled (idempotent).
ALTER TABLE public.inventory_locations ENABLE ROW LEVEL SECURITY;

-- Drop any legacy public policies and re-create store-aware ones.
DROP POLICY IF EXISTS "anon_select_inventory_locations" ON public.inventory_locations;
DROP POLICY IF EXISTS "anon_insert_inventory_locations" ON public.inventory_locations;
DROP POLICY IF EXISTS "anon_update_inventory_locations" ON public.inventory_locations;
DROP POLICY IF EXISTS "anon_delete_inventory_locations" ON public.inventory_locations;
DROP POLICY IF EXISTS "service_role_all_inventory_locations" ON public.inventory_locations;

CREATE POLICY "service_role_all_inventory_locations"
    ON public.inventory_locations
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

CREATE POLICY "anon_select_inventory_locations"
    ON public.inventory_locations
    FOR SELECT
    TO anon
    USING (true);

CREATE POLICY "authenticated_select_inventory_locations"
    ON public.inventory_locations
    FOR SELECT
    TO authenticated
    USING (store_id = public.current_store_id());

CREATE POLICY "authenticated_insert_inventory_locations"
    ON public.inventory_locations
    FOR INSERT
    TO authenticated
    WITH CHECK (store_id = public.current_store_id());

CREATE POLICY "authenticated_update_inventory_locations"
    ON public.inventory_locations
    FOR UPDATE
    TO authenticated
    USING (store_id = public.current_store_id())
    WITH CHECK (store_id = public.current_store_id());

CREATE POLICY "authenticated_delete_inventory_locations"
    ON public.inventory_locations
    FOR DELETE
    TO authenticated
    USING (store_id = public.current_store_id());