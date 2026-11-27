-- ---------------------------------------------------------------------------
-- Cashiers added to a store saw an empty register.
--
-- Every store-scoped RLS policy filters on `store_id = current_store_id()`,
-- and current_store_id() only read user_profiles.active_store_id. Accounts
-- created by "Add user" never had that column set, so the function returned
-- NULL and the new cashier could not see products, menu items, tables, etc.
--
-- 1. Make current_store_id() fall back to the user's first active membership.
-- 2. Set active_store_id when a member is added by email.
-- 3. Backfill profiles that already have memberships but no active store.
-- ---------------------------------------------------------------------------

create or replace function public.current_store_id()
returns uuid
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $fn$
  select coalesce(
    (select p.active_store_id from public.user_profiles p where p.id = auth.uid()),
    (
      select sm.store_id
      from public.store_members sm
      where sm.user_id = auth.uid()
        and sm.is_active is true
      order by sm.created_at
      limit 1
    )
  );
$fn$;

grant execute on function public.current_store_id() to authenticated, anon;

-- Adding an existing account should also make the store usable immediately.
create or replace function public.add_store_member_by_email(
  p_store_id uuid,
  p_email text,
  p_role text default 'cashier'
)
returns uuid
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $fn$
declare
  v_uid uuid;
  v_role text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if not public.is_store_admin(p_store_id) then
    raise exception 'Only a store administrator can add users to this store';
  end if;

  if p_email is null or trim(p_email) = '' then
    raise exception 'An email address is required';
  end if;

  v_role := case
    when p_role in ('admin', 'manager', 'cashier', 'viewer') then p_role
    else 'cashier'
  end;

  select u.id into v_uid
  from auth.users u
  where lower(u.email) = lower(trim(p_email))
  limit 1;

  if v_uid is null then
    raise exception 'No account found for %', trim(p_email);
  end if;

  insert into public.store_members (store_id, user_id, role, is_active)
  values (p_store_id, v_uid, v_role, true)
  on conflict (store_id, user_id) do update
    set role = excluded.role,
        is_active = true,
        updated_at = now();

  update public.user_profiles
  set active_store_id = coalesce(active_store_id, p_store_id),
      full_name = coalesce(nullif(full_name, ''), split_part(trim(p_email), '@', 1)),
      updated_at = now()
  where id = v_uid;

  return v_uid;
end;
$fn$;

grant execute on function public.add_store_member_by_email(uuid, text, text) to authenticated;

-- Backfill: anyone with an active membership but no active store.
update public.user_profiles p
set active_store_id = m.store_id,
    updated_at = now()
from (
  select distinct on (user_id) user_id, store_id
  from public.store_members
  where is_active is true
  order by user_id, created_at
) m
where p.id = m.user_id
  and p.active_store_id is null;
