-- Item-Environment sharing system
-- Allows products/menu items to be shared across environments or isolated per environment

-- 1. Add environment_id to items table for isolation
ALTER TABLE public.zra_products
  ADD COLUMN IF NOT EXISTS environment_id text,
  ADD COLUMN IF NOT EXISTS is_shared boolean NOT NULL DEFAULT false;

-- 2. Create item_environments junction table for selective sharing
CREATE TABLE IF NOT EXISTS public.zra_product_environments (
  product_id uuid NOT NULL REFERENCES public.zra_products(id) ON DELETE CASCADE,
  environment_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, environment_id)
);

-- 3. Add environment data isolation setting to other_settings
ALTER TABLE public.other_settings
  ADD COLUMN IF NOT EXISTS item_sharing_mode text NOT NULL DEFAULT 'shared',
  ADD COLUMN IF NOT EXISTS default_environment_for_new_items text;

-- 4. Create index for performance
CREATE INDEX IF NOT EXISTS idx_zra_products_environment ON public.zra_products(environment_id);
CREATE INDEX IF NOT EXISTS idx_zra_products_shared ON public.zra_products(is_shared);

-- 5. Add comment explaining sharing modes
COMMENT ON COLUMN public.other_settings.item_sharing_mode IS 'Controls how items are shared across environments: shared (all environments see all items), isolated (items only visible in their assigned environment), selective (items can be assigned to multiple specific environments)';
COMMENT ON COLUMN public.zra_products.environment_id IS 'The environment this item belongs to (when not shared). Null means shared across all.';
COMMENT ON COLUMN public.zra_products.is_shared IS 'If true, this item is visible in all environments regardless of environment_id.';