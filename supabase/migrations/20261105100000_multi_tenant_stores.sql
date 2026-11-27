-- Multi-tenant store model.
--
-- Every business row now belongs to a store. A user can belong to one or more
-- stores through store_members, and user_profiles.active_store_id selects the
-- store that the POS is currently working in. RLS keeps each store's data
-- isolated even though all stores share one Postgres database.

begin;

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Stores and memberships
-- ---------------------------------------------------------------------------

create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  owner_id uuid references auth.users(id) on delete set null,
  currency_code text not null default 'ZMW',
  currency_symbol text not null default 'K',
  timezone text not null default 'Africa/Lusaka',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.store_members (
  store_id uuid not null references public.stores(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'cashier' check (role in ('admin', 'manager', 'cashier', 'viewer')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (store_id, user_id)
);

create index if not exists store_members_user_id_idx on public.store_members(user_id);
create index if not exists store_members_store_id_idx on public.store_members(store_id);

alter table public.user_profiles
  add column if not exists active_store_id uuid references public.stores(id) on delete set null;

create index if not exists user_profiles_active_store_id_idx on public.user_profiles(active_store_id);

-- ---------------------------------------------------------------------------
-- 2. Store-aware helper functions
-- ---------------------------------------------------------------------------

create or replace function public.current_store_id()
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p.active_store_id
  from public.user_profiles p
  where p.id = auth.uid()
    and p.is_active is true;
$$;

create or replace function public.is_store_member(p_store_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.store_members sm
    where sm.store_id = p_store_id
      and sm.user_id = auth.uid()
      and sm.is_active is true
  );
$$;

create or replace function public.is_store_admin(p_store_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.store_members sm
    where sm.store_id = p_store_id
      and sm.user_id = auth.uid()
      and sm.role = 'admin'
      and sm.is_active is true
  );
$$;

create or replace function public.is_store_manager(p_store_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.store_members sm
    where sm.store_id = p_store_id
      and sm.user_id = auth.uid()
      and sm.role in ('admin', 'manager')
      and sm.is_active is true
  );
$$;

create or replace function public.is_store_staff(p_store_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.store_members sm
    where sm.store_id = p_store_id
      and sm.user_id = auth.uid()
      and sm.role in ('admin', 'manager', 'cashier')
      and sm.is_active is true
  );
$$;

-- Backwards-compatible helpers. They now mean "in the active store".
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.is_store_admin(public.current_store_id());
$$;

create or replace function public.is_manager()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.is_store_manager(public.current_store_id());
$$;

create or replace function public.is_pos_staff()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.is_store_staff(public.current_store_id());
$$;

create or replace function public.has_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.stores where is_active is true);
$$;

create or replace function public.can_manage_profile(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.store_members sm
    where sm.user_id = p_user_id
      and sm.is_active is true
      and public.is_store_admin(sm.store_id)
  );
$$;

create or replace function public.set_active_store(p_store_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.is_store_member(p_store_id) then
    raise exception 'You are not a member of this store';
  end if;
  update public.user_profiles
  set active_store_id = p_store_id,
      updated_at = now()
  where id = auth.uid();
  if not found then
    raise exception 'User profile not found';
  end if;
  return p_store_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Add store_id to every tenant table
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
  v_tables text[] := array[
    'booking_charges',
    'cash_transactions',
    'company_settings',
    'dining_orders',
    'dining_tables',
    'inventory_locations',
    'menu_categories',
    'menu_items',
    'mobile_money_config',
    'mobile_money_payments',
    'offline_sale_queue',
    'other_settings',
    'printer_settings',
    'purchase_order_items',
    'purchase_orders',
    'restaurant_order_items',
    'restaurant_orders',
    'restaurant_tables',
    'room_bookings',
    'rooms',
    'stock_adjustments',
    'stock_levels',
    'zra_api_logs',
    'zra_config',
    'zra_credit_notes',
    'zra_customers',
    'zra_debit_notes',
    'zra_invoices',
    'zra_notices',
    'zra_products',
    'zra_stock_movements',
    'zra_suppliers'
  ];
begin
  foreach t in array v_tables loop
    execute format('alter table public.%I add column if not exists store_id uuid', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Backfill the existing single-tenant data into a default store
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
  v_tables text[] := array[
    'booking_charges',
    'cash_transactions',
    'company_settings',
    'dining_orders',
    'dining_tables',
    'inventory_locations',
    'menu_categories',
    'menu_items',
    'mobile_money_config',
    'mobile_money_payments',
    'offline_sale_queue',
    'other_settings',
    'printer_settings',
    'purchase_order_items',
    'purchase_orders',
    'restaurant_order_items',
    'restaurant_orders',
    'restaurant_tables',
    'room_bookings',
    'rooms',
    'stock_adjustments',
    'stock_levels',
    'zra_api_logs',
    'zra_config',
    'zra_credit_notes',
    'zra_customers',
    'zra_debit_notes',
    'zra_invoices',
    'zra_notices',
    'zra_products',
    'zra_stock_movements',
    'zra_suppliers'
  ];
  v_owner uuid;
  v_store uuid;
  v_name text;
  v_location uuid;
begin
  select p.id into v_owner
  from public.user_profiles p
  where p.role = 'admin' and p.is_active is true
  order by p.created_at
  limit 1;

  if v_owner is null then
    select p.id into v_owner
    from public.user_profiles p
    order by p.created_at
    limit 1;
  end if;

  -- A brand-new install has no users yet. New sign-ups create their own store.
  if v_owner is null then
    return;
  end if;

  select nullif(trim(c.company_name), '') into v_name
  from public.company_settings c
  order by c.created_at
  limit 1;
  v_name := coalesce(v_name, 'My Store');

  insert into public.stores (name, slug, owner_id)
  values (
    v_name,
    trim(both '-' from lower(regexp_replace(v_name, '[^a-zA-Z0-9]+', '-', 'g')))
      || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8),
    v_owner
  )
  returning id into v_store;

  insert into public.store_members (store_id, user_id, role, is_active)
  select v_store,
         p.id,
         case when p.role in ('admin', 'manager', 'cashier', 'viewer') then p.role else 'cashier' end,
         p.is_active
  from public.user_profiles p
  on conflict (store_id, user_id) do nothing;

  update public.user_profiles
  set active_store_id = v_store
  where active_store_id is null;

  update public.company_settings set store_id = v_store where store_id is null;
  insert into public.company_settings (store_id, company_name)
  select v_store, v_name
  where not exists (select 1 from public.company_settings where store_id = v_store);

  update public.other_settings set store_id = v_store where store_id is null;
  insert into public.other_settings (store_id)
  select v_store
  where not exists (select 1 from public.other_settings where store_id = v_store);

  update public.printer_settings set store_id = v_store where store_id is null;
  insert into public.printer_settings (store_id)
  select v_store
  where not exists (select 1 from public.printer_settings where store_id = v_store);

  update public.mobile_money_config set store_id = v_store where store_id is null;
  insert into public.mobile_money_config (store_id)
  select v_store
  where not exists (select 1 from public.mobile_money_config where store_id = v_store);

  update public.zra_config set store_id = v_store where store_id is null;
  insert into public.zra_config (store_id, zra_enabled)
  select v_store, false
  where not exists (select 1 from public.zra_config where store_id = v_store);

  foreach t in array v_tables loop
    execute format('update public.%I set store_id = %L where store_id is null', t, v_store);
  end loop;

  select l.id into v_location
  from public.inventory_locations l
  where l.store_id = v_store
  order by l.created_at
  limit 1;

  if v_location is null then
    insert into public.inventory_locations (store_id, name, code, is_active)
    values (v_store, 'Main Store', 'MAIN', true)
    returning id into v_location;
  end if;

  insert into public.stock_levels (store_id, product_id, location_id, quantity)
  select v_store, p.id, v_location, coalesce(p.stock_quantity, 0)
  from public.zra_products p
  where p.store_id = v_store
  on conflict (product_id, location_id) do nothing;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Enforce store ownership, defaults and indexes
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
  v_tables text[] := array[
    'booking_charges',
    'cash_transactions',
    'company_settings',
    'dining_orders',
    'dining_tables',
    'inventory_locations',
    'menu_categories',
    'menu_items',
    'mobile_money_config',
    'mobile_money_payments',
    'offline_sale_queue',
    'other_settings',
    'printer_settings',
    'purchase_order_items',
    'purchase_orders',
    'restaurant_order_items',
    'restaurant_orders',
    'restaurant_tables',
    'room_bookings',
    'rooms',
    'stock_adjustments',
    'stock_levels',
    'zra_api_logs',
    'zra_config',
    'zra_credit_notes',
    'zra_customers',
    'zra_debit_notes',
    'zra_invoices',
    'zra_notices',
    'zra_products',
    'zra_stock_movements',
    'zra_suppliers'
  ];
begin
  foreach t in array v_tables loop
    execute format('alter table public.%I alter column store_id set default public.current_store_id()', t);
    execute format('alter table public.%I alter column store_id set not null', t);
    execute format('alter table public.%I drop constraint if exists %I', t, t || '_store_id_fkey');
    execute format(
      'alter table public.%I add constraint %I foreign key (store_id) references public.stores(id) on delete cascade',
      t, t || '_store_id_fkey'
    );
    execute format('create index if not exists %I on public.%I(store_id)', t || '_store_id_idx', t);
  end loop;
end;
$$;

-- One settings row per store.
create unique index if not exists company_settings_store_id_key on public.company_settings(store_id);
create unique index if not exists other_settings_store_id_key on public.other_settings(store_id);
create unique index if not exists printer_settings_store_id_key on public.printer_settings(store_id);
create unique index if not exists mobile_money_config_store_id_key on public.mobile_money_config(store_id);
create unique index if not exists zra_config_store_id_key on public.zra_config(store_id);

-- Unique business keys must be unique inside a store, not globally.
alter table public.zra_products drop constraint if exists zra_products_plu_key;
create unique index if not exists zra_products_store_plu_key on public.zra_products(store_id, plu);

alter table public.zra_customers drop constraint if exists zra_customers_digitax_id_key;
create unique index if not exists zra_customers_store_digitax_id_key on public.zra_customers(store_id, digitax_id);

alter table public.zra_suppliers drop constraint if exists zra_suppliers_digitax_id_key;
create unique index if not exists zra_suppliers_store_digitax_id_key on public.zra_suppliers(store_id, digitax_id);

-- Mobile-money references are generated by the POS and are used by provider
-- callbacks, which do not carry a store context. Keep them globally unique.
create unique index if not exists mobile_money_payments_reference_key on public.mobile_money_payments(reference);

-- ---------------------------------------------------------------------------
-- 6. Store defaults + store creation + signup profile trigger
-- ---------------------------------------------------------------------------

create or replace function public.seed_store_defaults(
  p_store_id uuid,
  p_name text,
  p_currency_code text default 'ZMW',
  p_currency_symbol text default 'K'
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.company_settings (store_id, company_name)
  values (p_store_id, p_name)
  on conflict (store_id) do nothing;

  insert into public.other_settings (store_id, currency_code, currency_symbol)
  values (
    p_store_id,
    coalesce(nullif(p_currency_code, ''), 'ZMW'),
    coalesce(nullif(p_currency_symbol, ''), 'K')
  )
  on conflict (store_id) do nothing;

  insert into public.printer_settings (store_id)
  values (p_store_id)
  on conflict (store_id) do nothing;

  insert into public.mobile_money_config (store_id)
  values (p_store_id)
  on conflict (store_id) do nothing;

  insert into public.zra_config (store_id, zra_enabled)
  values (p_store_id, false)
  on conflict (store_id) do nothing;

  if not exists (select 1 from public.inventory_locations where store_id = p_store_id) then
    insert into public.inventory_locations (store_id, name, code, is_active)
    values (p_store_id, 'Main Store', 'MAIN', true);
  end if;
end;
$$;

create or replace function public.ensure_user_profile()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text;
  v_name text;
begin
  if auth.uid() is null then
    return;
  end if;

  select u.email, coalesce(u.raw_user_meta_data ->> 'full_name', '')
  into v_email, v_name
  from auth.users u
  where u.id = auth.uid();

  insert into public.user_profiles (id, email, full_name, role, is_active)
  values (auth.uid(), coalesce(v_email, ''), coalesce(v_name, ''), 'cashier', true)
  on conflict (id) do nothing;
end;
$$;

create or replace function public.create_store(
  p_name text,
  p_currency_code text default 'ZMW',
  p_currency_symbol text default 'K'
)
returns public.stores
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_store public.stores;
  v_slug text;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;
  if p_name is null or trim(p_name) = '' then
    raise exception 'Store name is required';
  end if;

  perform public.ensure_user_profile();

  v_slug := trim(both '-' from lower(regexp_replace(trim(p_name), '[^a-zA-Z0-9]+', '-', 'g')));
  if v_slug = '' then
    v_slug := 'store';
  end if;
  v_slug := v_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);

  insert into public.stores (name, slug, owner_id, currency_code, currency_symbol)
  values (
    trim(p_name),
    v_slug,
    v_user,
    coalesce(nullif(p_currency_code, ''), 'ZMW'),
    coalesce(nullif(p_currency_symbol, ''), 'K')
  )
  returning * into v_store;

  insert into public.store_members (store_id, user_id, role, is_active)
  values (v_store.id, v_user, 'admin', true)
  on conflict (store_id, user_id)
  do update set role = 'admin', is_active = true, updated_at = now();

  update public.user_profiles
  set active_store_id = v_store.id,
      updated_at = now()
  where id = v_user;

  perform public.seed_store_defaults(v_store.id, v_store.name, v_store.currency_code, v_store.currency_symbol);

  return v_store;
end;
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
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
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 7. Replace every public RLS policy with store-aware policies
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
  r record;
  v_tenant_tables text[] := array[
    'booking_charges',
    'cash_transactions',
    'company_settings',
    'dining_orders',
    'dining_tables',
    'inventory_locations',
    'menu_categories',
    'menu_items',
    'mobile_money_config',
    'mobile_money_payments',
    'offline_sale_queue',
    'other_settings',
    'printer_settings',
    'purchase_order_items',
    'purchase_orders',
    'restaurant_order_items',
    'restaurant_orders',
    'restaurant_tables',
    'room_bookings',
    'rooms',
    'stock_adjustments',
    'stock_levels',
    'zra_api_logs',
    'zra_config',
    'zra_credit_notes',
    'zra_customers',
    'zra_debit_notes',
    'zra_invoices',
    'zra_notices',
    'zra_products',
    'zra_stock_movements',
    'zra_suppliers'
  ];
  v_staff_full text[] := array[
    'booking_charges',
    'dining_orders',
    'offline_sale_queue',
    'restaurant_order_items',
    'restaurant_orders',
    'restaurant_tables',
    'room_bookings',
    'stock_levels'
  ];
  v_manager_full text[] := array[
    'cash_transactions',
    'dining_tables',
    'inventory_locations',
    'menu_categories',
    'menu_items',
    'purchase_order_items',
    'purchase_orders',
    'rooms',
    'stock_adjustments',
    'zra_suppliers'
  ];
  v_staff_write_manager_delete text[] := array[
    'zra_credit_notes',
    'zra_customers',
    'zra_debit_notes',
    'zra_invoices',
    'zra_products',
    'zra_stock_movements'
  ];
  v_admin_write text[] := array[
    'company_settings',
    'other_settings',
    'printer_settings',
    'zra_notices'
  ];
begin
  foreach t in array v_tenant_tables loop
    execute format('alter table public.%I enable row level security', t);

    for r in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy if exists %I on public.%I', r.policyname, t);
    end loop;

    -- Everyone in the active store can read ordinary business data.
    execute format(
      'create policy %I on public.%I for select to authenticated using (store_id = public.current_store_id() and public.is_store_member(store_id))',
      t || '_store_select', t
    );
  end loop;

  -- Staff (admin, manager, cashier) can do everything.
  foreach t in array v_staff_full loop
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (store_id = public.current_store_id() and public.is_store_staff(store_id))',
      t || '_store_insert', t
    );
    execute format(
      'create policy %I on public.%I for update to authenticated using (store_id = public.current_store_id() and public.is_store_staff(store_id)) with check (store_id = public.current_store_id() and public.is_store_staff(store_id))',
      t || '_store_update', t
    );
    execute format(
      'create policy %I on public.%I for delete to authenticated using (store_id = public.current_store_id() and public.is_store_staff(store_id))',
      t || '_store_delete', t
    );
  end loop;

  -- Managers (admin, manager) can do everything.
  foreach t in array v_manager_full loop
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (store_id = public.current_store_id() and public.is_store_manager(store_id))',
      t || '_store_insert', t
    );
    execute format(
      'create policy %I on public.%I for update to authenticated using (store_id = public.current_store_id() and public.is_store_manager(store_id)) with check (store_id = public.current_store_id() and public.is_store_manager(store_id))',
      t || '_store_update', t
    );
    execute format(
      'create policy %I on public.%I for delete to authenticated using (store_id = public.current_store_id() and public.is_store_manager(store_id))',
      t || '_store_delete', t
    );
  end loop;

  -- Staff can write, managers can delete (audit-sensitive records).
  foreach t in array v_staff_write_manager_delete loop
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (store_id = public.current_store_id() and public.is_store_staff(store_id))',
      t || '_store_insert', t
    );
    execute format(
      'create policy %I on public.%I for update to authenticated using (store_id = public.current_store_id() and public.is_store_staff(store_id)) with check (store_id = public.current_store_id() and public.is_store_staff(store_id))',
      t || '_store_update', t
    );
    execute format(
      'create policy %I on public.%I for delete to authenticated using (store_id = public.current_store_id() and public.is_store_manager(store_id))',
      t || '_store_delete', t
    );
  end loop;

  -- Settings readable by members, writable by admins.
  foreach t in array v_admin_write loop
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (store_id = public.current_store_id() and public.is_store_admin(store_id))',
      t || '_store_insert', t
    );
    execute format(
      'create policy %I on public.%I for update to authenticated using (store_id = public.current_store_id() and public.is_store_admin(store_id)) with check (store_id = public.current_store_id() and public.is_store_admin(store_id))',
      t || '_store_update', t
    );
    execute format(
      'create policy %I on public.%I for delete to authenticated using (store_id = public.current_store_id() and public.is_store_admin(store_id))',
      t || '_store_delete', t
    );
  end loop;
end;
$$;

-- Admin-only configuration (contains secrets).
do $$
declare
  t text;
  r record;
  v_tables text[] := array['mobile_money_config', 'zra_config'];
begin
  foreach t in array v_tables loop
    for r in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy if exists %I on public.%I', r.policyname, t);
    end loop;
    execute format(
      'create policy %I on public.%I for select to authenticated using (store_id = public.current_store_id() and public.is_store_admin(store_id))',
      t || '_admin_select', t
    );
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (store_id = public.current_store_id() and public.is_store_admin(store_id))',
      t || '_admin_insert', t
    );
    execute format(
      'create policy %I on public.%I for update to authenticated using (store_id = public.current_store_id() and public.is_store_admin(store_id)) with check (store_id = public.current_store_id() and public.is_store_admin(store_id))',
      t || '_admin_update', t
    );
    execute format(
      'create policy %I on public.%I for delete to authenticated using (store_id = public.current_store_id() and public.is_store_admin(store_id))',
      t || '_admin_delete', t
    );
  end loop;
end;
$$;

-- Mobile-money payment rows are read by staff but written by the edge function
-- (service role) only.
do $$
declare
  r record;
begin
  for r in select policyname from pg_policies where schemaname = 'public' and tablename = 'mobile_money_payments' loop
    execute format('drop policy if exists %I on public.%I', r.policyname, 'mobile_money_payments');
  end loop;
  create policy mobile_money_payments_store_select
    on public.mobile_money_payments for select to authenticated
    using (store_id = public.current_store_id() and public.is_store_staff(store_id));
end;
$$;

-- ZRA API logs: staff can read, admins can clear.
do $$
declare
  r record;
begin
  for r in select policyname from pg_policies where schemaname = 'public' and tablename = 'zra_api_logs' loop
    execute format('drop policy if exists %I on public.%I', r.policyname, 'zra_api_logs');
  end loop;
  create policy zra_api_logs_store_select
    on public.zra_api_logs for select to authenticated
    using (store_id = public.current_store_id() and public.is_store_staff(store_id));
  create policy zra_api_logs_store_delete
    on public.zra_api_logs for delete to authenticated
    using (store_id = public.current_store_id() and public.is_store_admin(store_id));
end;
$$;

-- Stores: members can see their stores; admins can edit them.
alter table public.stores enable row level security;
do $$
declare r record;
begin
  for r in select policyname from pg_policies where schemaname = 'public' and tablename = 'stores' loop
    execute format('drop policy if exists %I on public.%I', r.policyname, 'stores');
  end loop;
  create policy stores_member_select on public.stores for select to authenticated
    using (public.is_store_member(id));
  create policy stores_admin_update on public.stores for update to authenticated
    using (public.is_store_admin(id)) with check (public.is_store_admin(id));
  create policy stores_admin_delete on public.stores for delete to authenticated
    using (public.is_store_admin(id));
end;
$$;

-- Memberships: users can see their own rows; store admins can manage their store.
alter table public.store_members enable row level security;
do $$
declare r record;
begin
  for r in select policyname from pg_policies where schemaname = 'public' and tablename = 'store_members' loop
    execute format('drop policy if exists %I on public.%I', r.policyname, 'store_members');
  end loop;
  create policy store_members_select on public.store_members for select to authenticated
    using (user_id = auth.uid() or public.is_store_admin(store_id));
  create policy store_members_insert on public.store_members for insert to authenticated
    with check (public.is_store_admin(store_id));
  create policy store_members_update on public.store_members for update to authenticated
    using (public.is_store_admin(store_id)) with check (public.is_store_admin(store_id));
  create policy store_members_delete on public.store_members for delete to authenticated
    using (public.is_store_admin(store_id));
end;
$$;

-- Profiles: own profile, or profiles of people in stores you administer.
alter table public.user_profiles enable row level security;
do $$
declare r record;
begin
  for r in select policyname from pg_policies where schemaname = 'public' and tablename = 'user_profiles' loop
    execute format('drop policy if exists %I on public.%I', r.policyname, 'user_profiles');
  end loop;
  create policy user_profiles_select on public.user_profiles for select to authenticated
    using (id = auth.uid() or public.can_manage_profile(id));
  create policy user_profiles_update on public.user_profiles for update to authenticated
    using (id = auth.uid() or public.can_manage_profile(id))
    with check (id = auth.uid() or public.can_manage_profile(id));
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Store-aware sale RPCs
-- ---------------------------------------------------------------------------

create or replace function public.record_sale(p_invoice jsonb, p_decrement_stock boolean default true)
returns table(invoice_id uuid, rcpt_no integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_invoice_id uuid;
  v_rcpt_no integer;
  v_store_id uuid;
begin
  if not public.is_pos_staff() then
    raise exception 'Not authorized';
  end if;

  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'No active store selected';
  end if;

  insert into public.zra_invoices as zi (
    store_id, localid, tpin, user_name, lines, refund, processed, sale_status, kind,
    sales_type, tot_item_cnt, tot_taxbl_amt, tot_tax_amt, tot_amt,
    location_id, stock_applied
  ) values (
    v_store_id,
    p_invoice ->> 'localid',
    coalesce(p_invoice ->> 'tpin', ''),
    coalesce(p_invoice ->> 'user_name', 'system'),
    coalesce(p_invoice -> 'lines', '[]'::jsonb),
    coalesce((p_invoice ->> 'refund')::boolean, false),
    coalesce((p_invoice ->> 'processed')::boolean, false),
    coalesce(p_invoice ->> 'sale_status', 'pending'),
    coalesce(p_invoice ->> 'kind', 'NORMAL'),
    coalesce(p_invoice ->> 'sales_type', 'N'),
    coalesce((p_invoice ->> 'tot_item_cnt')::integer, 0),
    coalesce((p_invoice ->> 'tot_taxbl_amt')::numeric, 0),
    coalesce((p_invoice ->> 'tot_tax_amt')::numeric, 0),
    coalesce((p_invoice ->> 'tot_amt')::numeric, 0),
    nullif(p_invoice ->> 'location_id', '')::uuid,
    false
  )
  returning zi.id, zi.rcpt_no into v_invoice_id, v_rcpt_no;

  if p_decrement_stock then
    perform public.apply_sale_stock(v_invoice_id);
    select zi.rcpt_no into v_rcpt_no
    from public.zra_invoices zi
    where zi.id = v_invoice_id
      and zi.store_id = v_store_id;
  end if;

  return query select v_invoice_id, v_rcpt_no;
end;
$$;

create or replace function public.apply_sale_stock(p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_line jsonb;
  v_plu text;
  v_qty numeric;
  v_product_id uuid;
  v_invoice_location uuid;
  v_line_location uuid;
  v_already boolean;
  v_store_id uuid;
begin
  if not public.is_pos_staff() then
    raise exception 'Not authorized';
  end if;

  v_store_id := public.current_store_id();

  select stock_applied, location_id
  into v_already, v_invoice_location
  from public.zra_invoices
  where id = p_invoice_id
    and store_id = v_store_id
  for update;

  if not found then
    raise exception 'Invoice not found in the active store';
  end if;

  if v_already is true then
    return;
  end if;

  for v_line in
    select *
    from jsonb_array_elements(
      (select lines from public.zra_invoices where id = p_invoice_id and store_id = v_store_id)
    )
  loop
    v_plu := v_line ->> 'plu';
    v_qty := coalesce((v_line ->> 'qty')::numeric, 0);
    if v_plu is null or v_qty <= 0 then
      continue;
    end if;

    select id into v_product_id
    from public.zra_products
    where store_id = v_store_id
      and plu = v_plu
    for update;

    if v_product_id is null then
      continue;
    end if;

    update public.zra_products
    set stock_quantity = greatest(0, stock_quantity - v_qty),
        updated_at = now()
    where id = v_product_id
      and store_id = v_store_id;

    v_line_location := v_invoice_location;
    if v_line_location is null then
      select location_id into v_line_location
      from public.stock_levels
      where store_id = v_store_id
        and product_id = v_product_id
        and quantity > 0
      order by quantity desc
      limit 1;
    end if;

    if v_line_location is not null then
      update public.stock_levels
      set quantity = greatest(0, quantity - v_qty),
          updated_at = now()
      where store_id = v_store_id
        and product_id = v_product_id
        and location_id = v_line_location;

      if not found then
        insert into public.stock_levels (store_id, product_id, location_id, quantity)
        values (v_store_id, v_product_id, v_line_location, 0)
        on conflict (product_id, location_id) do nothing;
      end if;
    end if;
  end loop;

  update public.zra_invoices
  set stock_applied = true
  where id = p_invoice_id
    and store_id = v_store_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Store-scoped public ZRA view
-- ---------------------------------------------------------------------------

drop view if exists public.zra_public_config;
create view public.zra_public_config as
select
  id,
  store_id,
  tpin,
  branch_id,
  environment,
  currency,
  zra_enabled,
  zra_enabled
    and tpin ~ '^[0-9]{10}$'
    and (coalesce(digitax_api_key, '') <> '' or (coalesce(api_key, '') <> '' and coalesce(branch_id, '') <> ''))
    as zra_ready,
  created_at,
  updated_at
from public.zra_config
where store_id = public.current_store_id();

grant select on public.zra_public_config to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Grants and function permissions
-- ---------------------------------------------------------------------------

grant usage on schema public to authenticated;

do $$
declare
  t text;
  v_tables text[] := array[
    'booking_charges',
    'cash_transactions',
    'company_settings',
    'dining_orders',
    'dining_tables',
    'inventory_locations',
    'menu_categories',
    'menu_items',
    'mobile_money_config',
    'mobile_money_payments',
    'offline_sale_queue',
    'other_settings',
    'printer_settings',
    'purchase_order_items',
    'purchase_orders',
    'restaurant_order_items',
    'restaurant_orders',
    'restaurant_tables',
    'room_bookings',
    'rooms',
    'stock_adjustments',
    'stock_levels',
    'user_profiles',
    'zra_api_logs',
    'zra_config',
    'zra_credit_notes',
    'zra_customers',
    'zra_debit_notes',
    'zra_invoices',
    'zra_notices',
    'zra_products',
    'zra_stock_movements',
    'zra_suppliers',
    'stores',
    'store_members'
  ];
begin
  foreach t in array v_tables loop
    execute format('revoke all on table public.%I from anon', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
  end loop;
end;
$$;

grant execute on function public.current_store_id() to authenticated;
grant execute on function public.is_store_member(uuid) to authenticated;
grant execute on function public.is_store_admin(uuid) to authenticated;
grant execute on function public.is_store_manager(uuid) to authenticated;
grant execute on function public.is_store_staff(uuid) to authenticated;
grant execute on function public.can_manage_profile(uuid) to authenticated;
grant execute on function public.set_active_store(uuid) to authenticated;
grant execute on function public.create_store(text, text, text) to authenticated;

revoke all on function public.seed_store_defaults(uuid, text, text, text) from public;
revoke all on function public.ensure_user_profile() from public;
revoke all on function public.handle_new_user() from public;

commit;
