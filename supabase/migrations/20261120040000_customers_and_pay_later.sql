-- ---------------------------------------------------------------------------
-- Migration: Add Customers & Pay Later / Credit Sales
-- ---------------------------------------------------------------------------

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null,
  phone text,
  email text,
  balance numeric default 0,
  created_at timestamptz default now()
);

alter table public.zra_invoices add column if not exists customer_id uuid references public.customers(id);
alter table public.zra_invoices add column if not exists payment_status text default 'paid';
alter table public.zra_invoices add column if not exists balance_due numeric default 0;

alter table public.customers enable row level security;

drop policy if exists "customers_store_select" on public.customers;
create policy "customers_store_select" on public.customers for select using (store_id = current_store_id());

drop policy if exists "customers_store_insert" on public.customers;
create policy "customers_store_insert" on public.customers for insert with check (store_id = current_store_id());

drop policy if exists "customers_store_update" on public.customers;
create policy "customers_store_update" on public.customers for update using (store_id = current_store_id());

grant all on public.customers to authenticated;
