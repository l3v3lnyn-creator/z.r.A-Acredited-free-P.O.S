-- ---------------------------------------------------------------------------
-- Restaurant settings tables (ported from the WnO POS restaurant schema)
--
-- The Settings UI gained five restaurant configuration sections:
--   * Table Groups / Floors
--   * Kitchen Display System (KDS)
--   * Course Routing
--   * Modifiers & Add-ons
--   * Payment Methods
--
-- These tables did not exist, so every save failed. This migration creates
-- them, scopes them to a store, and applies the hardened tenant policies.
--
-- Safe to run more than once.
-- ---------------------------------------------------------------------------

-- ── Table groups / floors ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.restaurant_table_groups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id    uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  name        text NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS restaurant_table_groups_store_name_key
  ON public.restaurant_table_groups (store_id, lower(name));
CREATE INDEX IF NOT EXISTS restaurant_table_groups_store_idx
  ON public.restaurant_table_groups (store_id);

-- ── Kitchen displays ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.restaurant_kitchen_displays (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id    uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  name        text NOT NULL,
  ip          text NOT NULL DEFAULT '',
  active      boolean NOT NULL DEFAULT true,
  -- Course ids routed to this display; jsonb so the array survives sync.
  courses     jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS restaurant_kitchen_displays_store_name_key
  ON public.restaurant_kitchen_displays (store_id, lower(name));
CREATE INDEX IF NOT EXISTS restaurant_kitchen_displays_store_idx
  ON public.restaurant_kitchen_displays (store_id);

-- ── Courses ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.restaurant_courses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id    uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  name        text NOT NULL,
  prep_time   integer NOT NULL DEFAULT 0,
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS restaurant_courses_store_name_key
  ON public.restaurant_courses (store_id, lower(name));
CREATE INDEX IF NOT EXISTS restaurant_courses_store_idx
  ON public.restaurant_courses (store_id);

-- ── Modifier groups ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.restaurant_modifier_groups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id    uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  name        text NOT NULL,
  -- min_qty / max_qty mirror the WnO flags: is a choice mandatory / capped.
  min_qty     boolean NOT NULL DEFAULT false,
  max_qty     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS restaurant_modifier_groups_store_name_key
  ON public.restaurant_modifier_groups (store_id, lower(name));
CREATE INDEX IF NOT EXISTS restaurant_modifier_groups_store_idx
  ON public.restaurant_modifier_groups (store_id);

-- ── Payment methods ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.restaurant_payment_methods (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id     uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  name         text NOT NULL,
  -- 0 Cash, 1 Card, 2 Cheque, 3 Bank Transfer, 4 Gift Card, 5 Member, 6 Other
  type         integer NOT NULL DEFAULT 0,
  open_drawer  boolean NOT NULL DEFAULT false,
  is_default   boolean NOT NULL DEFAULT false,
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS restaurant_payment_methods_store_name_key
  ON public.restaurant_payment_methods (store_id, lower(name));
CREATE INDEX IF NOT EXISTS restaurant_payment_methods_store_idx
  ON public.restaurant_payment_methods (store_id);

-- ── updated_at triggers ────────────────────────────────────────────────────
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY array[
    'restaurant_table_groups',
    'restaurant_kitchen_displays',
    'restaurant_courses',
    'restaurant_modifier_groups',
    'restaurant_payment_methods'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_touch_updated_at ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER trg_touch_updated_at BEFORE UPDATE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at()', t);
  END LOOP;
END $$;

-- ── RLS + tenant-scoped policies ───────────────────────────────────────────
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY array[
    'restaurant_table_groups',
    'restaurant_kitchen_displays',
    'restaurant_courses',
    'restaurant_modifier_groups',
    'restaurant_payment_methods'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_store_select', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated
         USING (store_id = public.current_store_id() AND public.is_store_member(store_id))',
      t || '_store_select', t);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_store_insert', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated
         WITH CHECK (store_id = public.current_store_id() AND public.is_store_member(store_id))',
      t || '_store_insert', t);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_store_update', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated
         USING (store_id = public.current_store_id() AND public.is_store_member(store_id))
         WITH CHECK (store_id = public.current_store_id() AND public.is_store_member(store_id))',
      t || '_store_update', t);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_store_delete', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated
         USING (store_id = public.current_store_id() AND public.is_store_member(store_id))',
      t || '_store_delete', t);
  END LOOP;
END $$;

-- ── Seed sensible defaults for every existing store ────────────────────────
INSERT INTO public.restaurant_table_groups (store_id, name, sort_order)
SELECT s.id, g.name, g.sort_order
FROM public.stores s
CROSS JOIN (VALUES ('Main Floor', 0), ('Terrace', 1)) AS g(name, sort_order)
ON CONFLICT DO NOTHING;

INSERT INTO public.restaurant_courses (store_id, name, prep_time, sort_order)
SELECT s.id, c.name, c.prep_time, c.sort_order
FROM public.stores s
CROSS JOIN (VALUES ('Starters', 10, 0), ('Main Course', 25, 1), ('Desserts', 10, 2)) AS c(name, prep_time, sort_order)
ON CONFLICT DO NOTHING;

INSERT INTO public.restaurant_payment_methods (store_id, name, type, open_drawer, is_default, active)
SELECT s.id, p.name, p.type, p.open_drawer, p.is_default, true
FROM public.stores s
CROSS JOIN (VALUES
  ('Cash', 0, true,  true),
  ('Card', 1, false, false),
  ('Mobile Money', 6, false, false)
) AS p(name, type, open_drawer, is_default)
ON CONFLICT DO NOTHING;
