-- ---------------------------------------------------------------------------
-- Let a store administrator attach an EXISTING account to their store.
--
-- Until now the only way to gain a membership was to create a brand-new
-- account, so a person who already had a login could never be added to a
-- second store. This RPC looks the account up by email (auth.users is not
-- readable by clients) and inserts the membership, guarded by is_store_admin.
-- ---------------------------------------------------------------------------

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

  -- Keep the profile row in sync for display purposes. The per-store role in
  -- store_members is what actually authorises access.
  update public.user_profiles
  set full_name = coalesce(nullif(full_name, ''), split_part(trim(p_email), '@', 1)),
      updated_at = now()
  where id = v_uid;

  return v_uid;
end;
$fn$;

grant execute on function public.add_store_member_by_email(uuid, text, text) to authenticated;
