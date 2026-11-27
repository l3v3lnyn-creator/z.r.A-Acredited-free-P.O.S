-- Three menu item images seeded from Pexels now return HTTP 404.
-- Clearing them lets the UI render its built-in placeholder instead of
-- requesting a dead URL (the UI also has an onError fallback for any future
-- dead image, but removing the bad data keeps the console clean).
--
-- Affected items: Chocolate Cake, Chicken Wings, Spring Rolls.

UPDATE public.menu_items
SET image_url = NULL,
    updated_at = now()
WHERE image_url IN (
  'https://images.pexels.com/photos/45202/pexels-photo-45202.jpeg?auto=compress&cs=tinysrgb&w=400',
  'https://images.pexels.com/photos/60616/pexels-photo-60616.jpeg?auto=compress&cs=tinysrgb&w=400',
  'https://images.pexels.com/photos/1294759/pexels-photo-1294759.jpeg?auto=compress&cs=tinysrgb&w=400'
);
