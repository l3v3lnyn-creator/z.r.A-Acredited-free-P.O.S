/*
# User management with role-based access control

## Purpose
Adds a `user_profiles` table that links to Supabase `auth.users` and stores a
role (`admin`, `manager`, `cashier`, `viewer`) plus a display name and active
flag. This enables the POS app to have multiple users with individual
passwords and different privileges.

## New Tables
- `user_profiles`
  - `id` (uuid, primary key, references `auth.users.id` ON DELETE CASCADE)
  - `email` (text, unique, not null) — mirrors auth.users email for easy listing
  - `full_name` (text, not null) — display name shown in the UI
  - `role` (text, not null, default 'cashier') — one of: admin, manager, cashier, viewer
  - `is_active` (boolean, default true) — allows deactivating users without deleting
  - `created_at` (timestamptz, default now())
  - `updated_at` (timestamptz, default now())

## Security
- RLS enabled on `user_profiles`.
- Any authenticated user can SELECT (they need to see who's who for display purposes).
- Only admin role can INSERT, UPDATE, DELETE (managing users is an admin-only function).
- Role is checked via a subquery: `EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')`.

## Important Notes
1. The first admin user must be created via the bootstrap edge function
   (`user-management`) which uses the service-role key to bypass RLS.
2. After the first admin exists, that admin can manage all subsequent users
   through the same edge function.
3. `is_active = false` users still exist in auth.users but the frontend
   should deny them login.
*/

CREATE TABLE IF NOT EXISTS user_profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text UNIQUE NOT NULL,
  full_name text NOT NULL,
  role text NOT NULL DEFAULT 'cashier' CHECK (role IN ('admin','manager','cashier','viewer')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;

-- Any authenticated user can read the user list
DROP POLICY IF EXISTS "read_all_user_profiles" ON user_profiles;
CREATE POLICY "read_all_user_profiles"
  ON user_profiles FOR SELECT
  TO authenticated USING (true);

-- Only admins can insert new user profiles
DROP POLICY IF EXISTS "admin_insert_user_profiles" ON user_profiles;
CREATE POLICY "admin_insert_user_profiles"
  ON user_profiles FOR INSERT
  TO authenticated WITH CHECK (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

-- Only admins can update user profiles
DROP POLICY IF EXISTS "admin_update_user_profiles" ON user_profiles;
CREATE POLICY "admin_update_user_profiles"
  ON user_profiles FOR UPDATE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

-- Only admins can delete user profiles
DROP POLICY IF EXISTS "admin_delete_user_profiles" ON user_profiles;
CREATE POLICY "admin_delete_user_profiles"
  ON user_profiles FOR DELETE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM user_profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

-- Index for fast role lookups
CREATE INDEX IF NOT EXISTS idx_user_profiles_role ON user_profiles(role);
