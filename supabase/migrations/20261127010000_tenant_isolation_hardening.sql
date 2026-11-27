-- Tenant isolation hardening
-- Audit date: 2026-11-27
-- Findings: SECURITY-AUDIT-TENANT-ISOLATION.md
--
-- Apply with:
--   supabase db push
-- or paste into the SQL editor / Management API.
--
-- This migration is idempotent and safe to re-run.

begin;

-- ============================================================================
-- 1. sync_apply_op: unauthenticated cross-tenant write (CRITICAL)
--
-- The inner apply function was exposed as its own PostgREST RPC and had no
-- auth check, so anyone holding the public anon key could write invoices,
-- payments, customers, products, menu items, tables and cash transactions
-- into any store. sync_push already checks membership; the inner function
-- must too.
-- ============================================================================

do $do$
begin
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'sync_apply_op'
  ) and not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'sync_apply_op_unchecked'
  ) then
    execute 'alter function public.sync_apply_op(jsonb, uuid, text) rename to sync_apply_op_unchecked';
  end if;
end
$do$;

revoke all on function public.sync_apply_op_unchecked(jsonb, uuid, text)
  from public, anon, authenticated;

create or replace function public.sync_apply_op(
  p_op jsonb,
  p_store_id uuid,
  p_device_id text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
begin
  if not public.is_store_member(p_store_id) then
    raise exception 'Not authorized for this store';
  end if;
  return public.sync_apply_op_unchecked(p_op, p_store_id, p_device_id);
end;
$function$;

-- Only internal callers (sync_push, owned by the definer) may reach it.
revoke all on function public.sync_apply_op(jsonb, uuid, text)
  from public, anon, authenticated;

-- ============================================================================
-- 2. RLS was disabled on three tables, two of them readable AND writable
--    with the public anon key (CRITICAL / HIGH)
-- ============================================================================

alter table public.sync_ops       enable row level security;
alter table public.pos_devices    enable row level security;
alter table public.receipt_blocks enable row level security;

-- sync_ops: operation log (ids, entity names, results) — admins only.
drop policy if exists sync_ops_store_select on public.sync_ops;
create policy sync_ops_store_select on public.sync_ops
  for select to authenticated
  using (store_id = public.current_store_id() and public.is_store_admin(store_id));

-- pos_devices: operational metadata, members may read. Writes go through
-- register_device() which runs as the table owner.
drop policy if exists pos_devices_store_select on public.pos_devices;
create policy pos_devices_store_select on public.pos_devices
  for select to authenticated
  using (store_id = public.current_store_id() and public.is_store_member(store_id));

-- receipt_blocks: fiscal receipt ranges, members may read. Writes go through
-- reserve_receipt_block().
drop policy if exists receipt_blocks_store_select on public.receipt_blocks;
create policy receipt_blocks_store_select on public.receipt_blocks
  for select to authenticated
  using (store_id = public.current_store_id() and public.is_store_member(store_id));

-- ============================================================================
-- 3. Drop anon table grants on business tables
-- ============================================================================

revoke all on public.customers      from anon;
revoke all on public.departments    from anon;
revoke all on public.sale_payments  from anon;
revoke all on public.stock_movements from anon;
revoke all on public.pos_devices    from anon;
revoke all on public.receipt_blocks from anon;
revoke all on public.sync_ops       from anon;

-- ============================================================================
-- 4. active_store_id pivot (HIGH)
--
-- current_store_id() trusts user_profiles.active_store_id, and users can
-- update their own profile. Setting it to a foreign store id let a member of
-- one store read and write another store's customers and departments.
-- set_active_store() already validates membership; this trigger enforces the
-- same rule for every update path, including direct PostgREST writes.
-- ============================================================================

create or replace function public.guard_active_store()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
begin
  if new.active_store_id is not distinct from old.active_store_id then
    return new;
  end if;

  -- service_role / migrations / definer routines without a JWT
  if auth.uid() is null then
    return new;
  end if;

  if new.active_store_id is not null and not exists (
    select 1
    from public.store_members sm
    where sm.store_id = new.active_store_id
      and sm.user_id = new.id
      and sm.is_active is true
  ) then
    raise exception 'active_store_id must reference a store you belong to';
  end if;

  return new;
end;
$function$;

drop trigger if exists trg_guard_active_store on public.user_profiles;
create trigger trg_guard_active_store
  before update of active_store_id on public.user_profiles
  for each row execute function public.guard_active_store();

-- ============================================================================
-- 5. customers / departments policies only tested store_id = current_store_id()
--    with no membership predicate, and customers UPDATE had no WITH CHECK.
--    Defence in depth for the same class of bug.
-- ============================================================================

drop policy if exists customers_store_select on public.customers;
drop policy if exists customers_store_insert on public.customers;
drop policy if exists customers_store_update on public.customers;

create policy customers_store_select on public.customers
  for select to authenticated
  using (store_id = public.current_store_id() and public.is_store_member(store_id));

create policy customers_store_insert on public.customers
  for insert to authenticated
  with check (store_id = public.current_store_id() and public.is_store_member(store_id));

create policy customers_store_update on public.customers
  for update to authenticated
  using (store_id = public.current_store_id() and public.is_store_member(store_id))
  with check (store_id = public.current_store_id() and public.is_store_member(store_id));

drop policy if exists authenticated_select_departments on public.departments;
drop policy if exists authenticated_insert_departments on public.departments;
drop policy if exists authenticated_update_departments on public.departments;
drop policy if exists authenticated_delete_departments on public.departments;

create policy authenticated_select_departments on public.departments
  for select to authenticated
  using (store_id = public.current_store_id() and public.is_store_member(store_id));

create policy authenticated_insert_departments on public.departments
  for insert to authenticated
  with check (store_id = public.current_store_id() and public.is_store_member(store_id));

create policy authenticated_update_departments on public.departments
  for update to authenticated
  using (store_id = public.current_store_id() and public.is_store_member(store_id))
  with check (store_id = public.current_store_id() and public.is_store_member(store_id));

create policy authenticated_delete_departments on public.departments
  for delete to authenticated
  using (store_id = public.current_store_id() and public.is_store_member(store_id));

-- ============================================================================
-- 6. Remove anon EXECUTE from every RPC that must not run before login.
--    Postgres grants EXECUTE to PUBLIC by default, and Supabase additionally
--    grants it to `anon` explicitly, so revoke both.
-- ============================================================================

revoke execute on function public.sync_push(uuid, text, jsonb)                from public, anon;
revoke execute on function public.sync_pull(uuid, jsonb, integer)             from public, anon;
revoke execute on function public.sync_pull_table(uuid, text, timestamptz, uuid, integer) from public, anon;
revoke execute on function public.record_sale(jsonb, boolean)                 from public, anon;
revoke execute on function public.apply_sale_stock(uuid)                      from public, anon;
revoke execute on function public.apply_stock_movement(jsonb)                 from public, anon;
revoke execute on function public.reserve_receipt_block(uuid, text, integer)  from public, anon;
revoke execute on function public.soft_delete_invoice(uuid)                   from public, anon;
revoke execute on function public.update_receipt_meta(uuid, text, text)       from public, anon;
revoke execute on function public.add_store_member_by_email(uuid, text, text) from public, anon;
revoke execute on function public.register_device(uuid, text, text)           from public, anon;
revoke execute on function public.create_store(text, text, text)              from public, anon;
revoke execute on function public.set_active_store(uuid)                      from public, anon;
revoke execute on function public.ensure_user_profile()                       from public, anon;
revoke execute on function public.seed_store_defaults(uuid, text, text, text) from public, anon;
revoke execute on function public.handle_new_user()                           from public, anon;

grant execute on function public.sync_push(uuid, text, jsonb)                to authenticated;
grant execute on function public.sync_pull(uuid, jsonb, integer)             to authenticated;
grant execute on function public.sync_pull_table(uuid, text, timestamptz, uuid, integer) to authenticated;
grant execute on function public.record_sale(jsonb, boolean)                 to authenticated;
grant execute on function public.apply_sale_stock(uuid)                      to authenticated;
grant execute on function public.apply_stock_movement(jsonb)                 to authenticated;
grant execute on function public.reserve_receipt_block(uuid, text, integer)  to authenticated;
grant execute on function public.soft_delete_invoice(uuid)                   to authenticated;
grant execute on function public.update_receipt_meta(uuid, text, text)       to authenticated;
grant execute on function public.add_store_member_by_email(uuid, text, text) to authenticated;
grant execute on function public.register_device(uuid, text, text)           to authenticated;
grant execute on function public.create_store(text, text, text)              to authenticated;
grant execute on function public.set_active_store(uuid)                      to authenticated;
grant execute on function public.ensure_user_profile()                       to authenticated;
grant execute on function public.seed_store_defaults(uuid, text, text, text) to authenticated;
-- handle_new_user is a trigger function; no role needs EXECUTE.

commit;
