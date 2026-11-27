-- ---------------------------------------------------------------------------
-- Fix: every new sign-up failed with "Database error saving new user"
--
-- The deployed copy of handle_new_user() still tried to insert the literal
-- placeholder 'YOUR_DEFAULT_STORE_ID' into store_members.store_id (uuid), so
-- Postgres aborted the insert on auth.users and Supabase returned HTTP 500.
-- That broke both self sign-up and "Add user" from the Users screen.
--
-- The trigger must only provision the profile. Store membership is handled by
-- create_store() (owner becomes admin) and by the Users screen (admin adds a
-- member), so no default store is needed in a multi-tenant deployment.
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $fn$
begin
  insert into public.user_profiles (id, email, full_name, role, is_active)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    'cashier',
    true
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(nullif(excluded.full_name, ''), public.user_profiles.full_name),
        updated_at = now();

  return new;
exception
  when others then
    -- Never block account creation because of profile provisioning.
    raise warning 'handle_new_user failed for %: %', new.id, sqlerrm;
    return new;
end;
$fn$;

-- Re-attach the trigger so the corrected function is definitely the one used.
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- Make sure the callers that need it can still reach the helper.
grant execute on function public.handle_new_user() to supabase_auth_admin;
grant execute on function public.ensure_user_profile() to authenticated;

-- Backfill profiles for any auth user that was created while the trigger was broken.
insert into public.user_profiles (id, email, full_name, role, is_active)
select
  u.id,
  coalesce(u.email, ''),
  coalesce(u.raw_user_meta_data ->> 'full_name', ''),
  'cashier',
  true
from auth.users u
on conflict (id) do nothing;
