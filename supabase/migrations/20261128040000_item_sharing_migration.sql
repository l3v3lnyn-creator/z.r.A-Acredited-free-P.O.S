-- Migration script to set up item sharing for existing products
-- Run this after applying the schema migration

-- 1. First, ensure all existing products are marked as shared (default behavior)
UPDATE public.zra_products
SET is_shared = true,
    environment_id = null
WHERE is_shared IS NULL OR is_shared = false;

-- 2. Set default item_sharing_mode to 'shared' for all stores that don't have it set
UPDATE public.other_settings
SET item_sharing_mode = 'shared',
    default_environment_for_new_items = null
WHERE item_sharing_mode IS NULL;

-- 3. Verify the changes
SELECT 'zra_products' as table_name, count(*) as total, 
       count(*) filter (where is_shared) as shared_count,
       count(*) filter (where not is_shared) as isolated_count
FROM public.zra_products
UNION ALL
SELECT 'other_settings', count(*), 
       count(*) filter (where item_sharing_mode = 'shared'),
       count(*) filter (where item_sharing_mode = 'isolated')
FROM public.other_settings;

-- 4. Create a function to get visible products for an environment
-- This can be used in the product queries
/*
CREATE OR REPLACE FUNCTION get_visible_products(p_store_id uuid, p_environment_id text, p_sharing_mode text)
RETURNS SETOF public.zra_products AS $$
BEGIN
  IF p_sharing_mode = 'shared' THEN
    RETURN QUERY SELECT * FROM public.zra_products WHERE store_id = p_store_id;
  ELSIF p_sharing_mode = 'isolated' THEN
    RETURN QUERY SELECT * FROM public.zra_products 
      WHERE store_id = p_store_id AND (environment_id = p_environment_id OR is_shared);
  ELSIF p_sharing_mode = 'selective' THEN
    RETURN QUERY SELECT DISTINCT p.* FROM public.zra_products p
      LEFT JOIN public.zra_product_environments pe ON p.id = pe.product_id
      WHERE p.store_id = p_store_id 
      AND (p.is_shared OR p.environment_id = p_environment_id OR pe.environment_id = p_environment_id);
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
*/

-- 5. Example: Move some products to be environment-specific (run manually as needed)
-- UPDATE public.zra_products SET is_shared = false, environment_id = 'restaurant' WHERE name ILIKE '%food%' OR name ILIKE '%drink%';