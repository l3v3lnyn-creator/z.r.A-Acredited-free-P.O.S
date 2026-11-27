-- Step 1: Null out existing category_id values (they point to old `categories` table)
UPDATE menu_items SET category_id = NULL WHERE category_id IS NOT NULL;

-- Step 2: Drop old FK and add new one pointing to menu_categories
ALTER TABLE menu_items DROP CONSTRAINT IF EXISTS menu_items_category_id_fkey;
ALTER TABLE menu_items
  ADD CONSTRAINT menu_items_category_id_fkey
  FOREIGN KEY (category_id) REFERENCES menu_categories(id) ON DELETE SET NULL;

-- Step 3: Insert categories into menu_categories (idempotent)
INSERT INTO menu_categories (name, sort_order, is_active)
SELECT v.name, v.sort_order, v.is_active
FROM (VALUES
  ('Starters', 1, true),
  ('Mains', 2, true),
  ('Burgers', 3, true),
  ('Pizza', 4, true),
  ('Sides', 5, true),
  ('Desserts', 6, true),
  ('Drinks', 7, true),
  ('Hot Beverages', 8, true),
  ('Cold Drinks', 9, true)
) AS v(name, sort_order, is_active)
WHERE NOT EXISTS (
  SELECT 1
  FROM menu_categories c
  WHERE c.name = v.name AND c.location_id IS NULL
);

-- Step 4: Assign existing items to the new menu_categories table
-- The old items had names we can categorize manually
DO $$
DECLARE
  cat_starters uuid; cat_mains uuid; cat_burgers uuid; cat_pizza uuid;
  cat_desserts uuid; cat_drinks uuid;
BEGIN
  SELECT id INTO cat_starters FROM menu_categories WHERE name = 'Starters' LIMIT 1;
  SELECT id INTO cat_mains FROM menu_categories WHERE name = 'Mains' LIMIT 1;
  SELECT id INTO cat_burgers FROM menu_categories WHERE name = 'Burgers' LIMIT 1;
  SELECT id INTO cat_pizza FROM menu_categories WHERE name = 'Pizza' LIMIT 1;
  SELECT id INTO cat_desserts FROM menu_categories WHERE name = 'Desserts' LIMIT 1;
  SELECT id INTO cat_drinks FROM menu_categories WHERE name = 'Drinks' LIMIT 1;

  -- Assign existing items to categories based on their names
  UPDATE menu_items SET category_id = cat_starters WHERE name IN ('Bruschetta', 'Calamari', 'Chicken Wings', 'Spring Rolls') AND category_id IS NULL;
  UPDATE menu_items SET category_id = cat_mains WHERE name IN ('Beef Steak', 'Caesar Salad', 'Chicken Alfredo', 'Fish & Chips', 'Grilled Salmon', 'Lamb Chops') AND category_id IS NULL;
  UPDATE menu_items SET category_id = cat_burgers WHERE name IN ('Chicken Burger', 'Classic Cheeseburger', 'Double Bacon Burger', 'Veggie Burger') AND category_id IS NULL;
  UPDATE menu_items SET category_id = cat_pizza WHERE name IN ('BBQ Chicken', 'Margherita', 'Pepperoni', 'Quattro Formaggi') AND category_id IS NULL;
  UPDATE menu_items SET category_id = cat_desserts WHERE name IN ('Cheesecake', 'Chocolate Cake', 'Ice Cream Sundae', 'Tiramisu') AND category_id IS NULL;
  UPDATE menu_items SET category_id = cat_drinks WHERE name IN ('Coca-Cola', 'Craft Beer', 'Fresh Orange Juice', 'Iced Coffee', 'Red Wine (glass)', 'Sparkling Water') AND category_id IS NULL;
END $$;

-- Step 5: Insert all new menu items
DO $$
DECLARE
  cat_starters uuid; cat_mains uuid; cat_burgers uuid; cat_pizza uuid;
  cat_sides uuid; cat_desserts uuid; cat_drinks uuid;
  cat_hot_bev uuid; cat_cold_drinks uuid;
BEGIN
  SELECT id INTO cat_starters FROM menu_categories WHERE name = 'Starters' LIMIT 1;
  SELECT id INTO cat_mains FROM menu_categories WHERE name = 'Mains' LIMIT 1;
  SELECT id INTO cat_burgers FROM menu_categories WHERE name = 'Burgers' LIMIT 1;
  SELECT id INTO cat_pizza FROM menu_categories WHERE name = 'Pizza' LIMIT 1;
  SELECT id INTO cat_sides FROM menu_categories WHERE name = 'Sides' LIMIT 1;
  SELECT id INTO cat_desserts FROM menu_categories WHERE name = 'Desserts' LIMIT 1;
  SELECT id INTO cat_drinks FROM menu_categories WHERE name = 'Drinks' LIMIT 1;
  SELECT id INTO cat_hot_bev FROM menu_categories WHERE name = 'Hot Beverages' LIMIT 1;
  SELECT id INTO cat_cold_drinks FROM menu_categories WHERE name = 'Cold Drinks' LIMIT 1;

  -- Starters
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_starters, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('Chicken Wings (8 pcs)', 'Crispy fried chicken wings tossed in peri-peri sauce, served with blue cheese dip', 65.00, 28.00, 'STANDARD_RATED', 'ST001', 15, 'starter', 'Gluten, Dairy', 420, true, 9),
    ('Calamari Rings', 'Lightly battered calamari rings fried golden, served with tartar sauce and lemon wedges', 75.00, 35.00, 'STANDARD_RATED', 'ST002', 12, 'starter', 'Gluten', 380, true, 10),
    ('Samoosa (Beef)', 'Traditional triangular pastry filled with spiced minced beef and peas (2 pcs)', 30.00, 10.00, 'STANDARD_RATED', 'ST006', 8, 'starter', 'Gluten', 180, true, 11),
    ('Cream of Mushroom Soup', 'Velvety mushroom cream soup served with warm garlic bread', 55.00, 22.00, 'STANDARD_RATED', 'ST007', 15, 'starter', 'Dairy, Gluten', 240, true, 12),
    ('Prawns Pil-Pil', 'Sizzling prawns in garlic, chili, and herb butter sauce', 95.00, 50.00, 'STANDARD_RATED', 'ST008', 12, 'starter', 'Shellfish, Dairy', 320, true, 13)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);

  -- Mains
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_mains, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('Nshima & Beef Stew', 'Traditional Zambian nshima with rich beef stew and relish', 75.00, 30.00, 'STANDARD_RATED', 'MN003', 15, 'main', 'None', 650, true, 9),
    ('Nshima & Grilled Fish', 'Nshima with whole grilled tilapia and vegetables', 90.00, 40.00, 'STANDARD_RATED', 'MN004', 20, 'main', 'None', 580, true, 10),
    ('Peri-Peri Half Chicken', 'Flame-grilled half chicken basted in peri-peri sauce, with chips and coleslaw', 130.00, 60.00, 'STANDARD_RATED', 'MN005', 25, 'main', 'None', 850, true, 11),
    ('Vegetable Curry', 'Mixed seasonal vegetables in a fragrant curry sauce, served with rice', 85.00, 32.00, 'STANDARD_RATED', 'MN006', 18, 'main', 'None', 480, true, 12),
    ('Chicken Wrap', 'Grilled chicken, lettuce, tomato, avocado, and mayo in a soft tortilla', 85.00, 35.00, 'STANDARD_RATED', 'MN009', 12, 'main', 'Gluten, Egg', 450, true, 13),
    ('Pad Thai Noodles', 'Stir-fried rice noodles with chicken, egg, bean sprouts, peanuts, and lime', 95.00, 38.00, 'STANDARD_RATED', 'MN010', 15, 'main', 'Egg, Peanuts, Soy', 550, true, 14)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);

  -- Burgers
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_burgers, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('Beef Burger Deluxe', '250g beef patty, cheddar, bacon, caramelized onion, lettuce, tomato, brioche bun, with fries', 125.00, 55.00, 'STANDARD_RATED', 'BG001', 18, 'main', 'Gluten, Dairy', 820, true, 4),
    ('Spicy Chicken Burger', 'Crispy fried chicken thigh, jalapenos, pepper jack cheese, chipotle mayo, with fries', 110.00, 48.00, 'STANDARD_RATED', 'BG002', 15, 'main', 'Gluten, Dairy, Egg', 750, true, 5),
    ('Fish Burger', 'Battered hake fillet, tartar sauce, lettuce, and cheese on a soft bun, with fries', 100.00, 42.00, 'STANDARD_RATED', 'BG003', 15, 'main', 'Gluten, Fish, Dairy', 680, true, 6)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);

  -- Pizza
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_pizza, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('Hawaiian Pizza', 'Wood-fired pizza with ham, pineapple, mozzarella, and tomato sauce', 110.00, 45.00, 'STANDARD_RATED', 'PZ004', 15, 'main', 'Gluten, Dairy', 780, true, 4),
    ('Meat Lovers Pizza', 'Wood-fired pizza with pepperoni, beef, bacon, sausage, and extra cheese', 140.00, 60.00, 'STANDARD_RATED', 'PZ005', 15, 'main', 'Gluten, Dairy', 950, true, 5),
    ('Vegetarian Pizza', 'Wood-fired pizza with bell peppers, mushrooms, onions, olives, and mozzarella', 100.00, 40.00, 'STANDARD_RATED', 'PZ006', 15, 'main', 'Gluten, Dairy', 680, true, 6),
    ('Chicken Tikka Pizza', 'Wood-fired pizza with tandoori chicken, red onion, coriander, and mozzarella', 120.00, 50.00, 'STANDARD_RATED', 'PZ007', 15, 'main', 'Gluten, Dairy', 820, true, 7)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);

  -- Sides
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_sides, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('French Fries', 'Golden fried potato chips with sea salt', 35.00, 12.00, 'STANDARD_RATED', 'SD001', 8, 'side', 'None', 340, true, 1),
    ('Sweet Potato Fries', 'Crispy sweet potato fries with chipotle mayo dip', 40.00, 15.00, 'STANDARD_RATED', 'SD002', 8, 'side', 'Egg', 320, true, 2),
    ('Coleslaw', 'Creamy cabbage and carrot coleslaw', 25.00, 8.00, 'STANDARD_RATED', 'SD003', 5, 'side', 'Dairy, Egg', 150, true, 3),
    ('Garlic Bread', 'Toasted baguette with garlic butter and herbs', 30.00, 10.00, 'STANDARD_RATED', 'SD004', 6, 'side', 'Gluten, Dairy', 260, true, 4),
    ('Seasonal Vegetables', 'Steamed seasonal vegetables with herb butter', 30.00, 10.00, 'STANDARD_RATED', 'SD005', 8, 'side', 'Dairy', 120, true, 5),
    ('Onion Rings', 'Crispy battered onion rings with dip', 35.00, 12.00, 'STANDARD_RATED', 'SD006', 8, 'side', 'Gluten', 300, true, 6),
    ('Mixed Green Salad', 'Fresh greens, cherry tomatoes, cucumber, and vinaigrette', 35.00, 12.00, 'STANDARD_RATED', 'SD007', 5, 'side', 'None', 90, true, 7)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);

  -- Desserts
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_desserts, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('Chocolate Brownie', 'Warm chocolate brownie with vanilla ice cream and chocolate sauce', 55.00, 22.00, 'STANDARD_RATED', 'DS001', 10, 'dessert', 'Gluten, Dairy, Egg', 480, true, 4),
    ('Vanilla Ice Cream', 'Two scoops of vanilla bean ice cream with chocolate sauce', 35.00, 12.00, 'STANDARD_RATED', 'DS003', 3, 'dessert', 'Dairy', 280, true, 5),
    ('Fresh Fruit Salad', 'Seasonal fresh fruits with a honey-lime dressing', 40.00, 15.00, 'STANDARD_RATED', 'DS004', 5, 'dessert', 'None', 150, true, 6),
    ('Lemon Cheesecake', 'Creamy lemon cheesecake on a buttery biscuit base', 55.00, 22.00, 'STANDARD_RATED', 'DS005', 5, 'dessert', 'Gluten, Dairy, Egg', 420, true, 7),
    ('Banana Fritters', 'Golden-fried banana fritters with cinnamon sugar', 35.00, 12.00, 'STANDARD_RATED', 'DS006', 8, 'dessert', 'Gluten', 320, true, 8)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);

  -- Hot Beverages
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_hot_bev, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('Americano', 'Double shot of espresso with hot water', 25.00, 8.00, 'STANDARD_RATED', 'HB001', 3, 'drinks', 'None', 10, true, 1),
    ('Cappuccino', 'Espresso with steamed milk and chocolate dusting', 30.00, 10.00, 'STANDARD_RATED', 'HB002', 4, 'drinks', 'Dairy', 120, true, 2),
    ('Latte', 'Espresso with steamed milk and a light foam', 30.00, 10.00, 'STANDARD_RATED', 'HB003', 4, 'drinks', 'Dairy', 150, true, 3),
    ('Hot Chocolate', 'Rich hot chocolate with whipped cream', 35.00, 12.00, 'STANDARD_RATED', 'HB004', 5, 'drinks', 'Dairy', 260, true, 4),
    ('English Breakfast Tea', 'Classic black tea served with milk and sugar', 20.00, 5.00, 'STANDARD_RATED', 'HB005', 3, 'drinks', 'None', 5, true, 5),
    ('Green Tea', 'Refreshing jasmine green tea', 20.00, 5.00, 'STANDARD_RATED', 'HB006', 3, 'drinks', 'None', 5, true, 6),
    ('Cappuccino (Oat Milk)', 'Cappuccino made with oat milk', 35.00, 12.00, 'STANDARD_RATED', 'HB007', 4, 'drinks', 'None', 110, true, 7)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);

  -- Cold Drinks
  INSERT INTO menu_items (name, description, price, cost_price, category_id, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  SELECT v.name, v.description, v.price, v.cost_price, cat_cold_drinks, v.vat_cat, v.plu, v.prep_time_mins, v.default_course, v.allergens, v.calories, v.is_available, v.sort_order
  FROM (VALUES
    ('Fanta Orange (330ml)', 'Chilled Fanta Orange can', 18.00, 8.00, 'STANDARD_RATED', 'CD002', 1, 'drinks', 'None', 160, true, 2),
    ('Sprite (330ml)', 'Chilled Sprite can', 18.00, 8.00, 'STANDARD_RATED', 'CD003', 1, 'drinks', 'None', 130, true, 3),
    ('Still Water (500ml)', 'Bottled still water', 12.00, 4.00, 'STANDARD_RATED', 'CD004', 1, 'drinks', 'None', 0, true, 4),
    ('Mango Smoothie', 'Fresh mango blended with yogurt and honey', 35.00, 14.00, 'STANDARD_RATED', 'CD007', 4, 'drinks', 'Dairy', 180, true, 7),
    ('Lemonade', 'Fresh lemonade with mint', 25.00, 8.00, 'STANDARD_RATED', 'CD008', 3, 'drinks', 'None', 120, true, 8),
    ('Castle Lite (330ml)', 'Chilled Castle Lite beer', 25.00, 12.00, 'STANDARD_RATED', 'CD009', 1, 'drinks', 'None', 115, true, 9),
    ('Moscow Mule', 'Vodka, ginger beer, and lime served over ice', 55.00, 25.00, 'STANDARD_RATED', 'CD010', 3, 'drinks', 'None', 180, true, 10),
    ('House White Wine (Glass)', 'House white wine, 175ml glass', 45.00, 20.00, 'STANDARD_RATED', 'CD012', 1, 'drinks', 'Sulphites', 120, true, 12)
  ) AS v(name, description, price, cost_price, vat_cat, plu, prep_time_mins, default_course, allergens, calories, is_available, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE name = v.name);
END $$;
