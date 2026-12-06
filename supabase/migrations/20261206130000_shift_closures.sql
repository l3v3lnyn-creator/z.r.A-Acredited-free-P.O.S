-- Drawer counts for a closed shift.
--
-- The till writes the closure locally and queues a `shift_closure` op, so a
-- cashier can count the drawer and close a shift with no network. This table is
-- the server-side home of those records; sync_apply_op_v8 upserts them and
-- leaves every other entity to v7.
--
-- Additive and idempotent: re-running only replaces the same closure with the
-- same values.

create table if not exists public.shift_closures (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  location_id uuid,
  cashier_name text not null default '',
  shift_date date not null,
  opened_at timestamptz,
  closed_at timestamptz not null default now(),
  opening_float numeric not null default 0,
  cash_sales numeric not null default 0,
  pay_in numeric not null default 0,
  pay_out numeric not null default 0,
  expenses numeric not null default 0,
  expected_cash numeric not null default 0,
  counted_cash numeric not null default 0,
  variance numeric not null default 0,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists shift_closures_store_day
  on public.shift_closures (store_id, shift_date);

alter table public.shift_closures enable row level security;

drop policy if exists shift_closures_select on public.shift_closures;
create policy shift_closures_select on public.shift_closures
  for select to authenticated
  using (public.is_store_member(store_id));

drop policy if exists shift_closures_write on public.shift_closures;
create policy shift_closures_write on public.shift_closures
  for all to authenticated
  using (public.is_store_admin(store_id))
  with check (public.is_store_admin(store_id));

-- ── Upsert shift closures, then delegate to v7 ──────────────────────────────

create or replace function public.sync_apply_op_v8(
  p_op jsonb,
  p_store_id uuid,
  p_device_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payload jsonb := coalesce(p_op->'payload', '{}'::jsonb);
  v_id uuid;
begin
  if coalesce(p_op->>'entity', '') = 'shift_closure'
     and coalesce(p_op->>'op', 'insert') = 'insert' then
    v_id := coalesce(nullif(v_payload->>'id', '')::uuid, gen_random_uuid());

    insert into public.shift_closures (
      id, store_id, location_id, cashier_name, shift_date, opened_at, closed_at,
      opening_float, cash_sales, pay_in, pay_out, expenses,
      expected_cash, counted_cash, variance, note, updated_at
    )
    values (
      v_id,
      p_store_id,
      nullif(v_payload->>'location_id', '')::uuid,
      coalesce(v_payload->>'cashier_name', ''),
      coalesce(nullif(v_payload->>'shift_date', '')::date, current_date),
      nullif(v_payload->>'opened_at', '')::timestamptz,
      coalesce(nullif(v_payload->>'closed_at', '')::timestamptz, now()),
      coalesce((v_payload->>'opening_float')::numeric, 0),
      coalesce((v_payload->>'cash_sales')::numeric, 0),
      coalesce((v_payload->>'pay_in')::numeric, 0),
      coalesce((v_payload->>'pay_out')::numeric, 0),
      coalesce((v_payload->>'expenses')::numeric, 0),
      coalesce((v_payload->>'expected_cash')::numeric, 0),
      coalesce((v_payload->>'counted_cash')::numeric, 0),
      coalesce((v_payload->>'variance')::numeric, 0),
      v_payload->>'note',
      now()
    )
    on conflict (id) do update set
      location_id = excluded.location_id,
      cashier_name = excluded.cashier_name,
      shift_date = excluded.shift_date,
      opened_at = excluded.opened_at,
      closed_at = excluded.closed_at,
      opening_float = excluded.opening_float,
      cash_sales = excluded.cash_sales,
      pay_in = excluded.pay_in,
      pay_out = excluded.pay_out,
      expenses = excluded.expenses,
      expected_cash = excluded.expected_cash,
      counted_cash = excluded.counted_cash,
      variance = excluded.variance,
      note = excluded.note,
      updated_at = now();

    return jsonb_build_object('status', 'applied', 'server_id', v_id);
  end if;

  return public.sync_apply_op_v7(p_op, p_store_id, p_device_id);
end;
$$;

-- ── Route sync_push through v8 ──────────────────────────────────────────────

create or replace function public.sync_push(
  p_store_id uuid,
  p_device_id text,
  p_ops jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_op jsonb;
  v_result jsonb;
  v_results jsonb := '[]'::jsonb;
  v_exists boolean;
begin
  if not public.is_store_member(p_store_id) then
    raise exception 'Not authorized for this store';
  end if;

  for v_op in select * from jsonb_array_elements(coalesce(p_ops, '[]'::jsonb)) loop
    if nullif(v_op->>'op_id', '') is null then
      continue;
    end if;

    select exists(
      select 1 from public.sync_ops where op_id = (v_op->>'op_id')::uuid
    ) into v_exists;

    if v_exists then
      v_result := jsonb_build_object('op_id', v_op->>'op_id', 'status', 'duplicate');
    else
      begin
        v_result := public.sync_apply_op_v8(v_op, p_store_id, p_device_id)
                    || jsonb_build_object('op_id', v_op->>'op_id');

        insert into public.sync_ops (op_id, store_id, device_id, entity, entity_id, result)
        values (
          (v_op->>'op_id')::uuid,
          p_store_id,
          coalesce(p_device_id, 'unknown'),
          coalesce(v_op->>'entity', 'unknown'),
          coalesce(v_op->>'entity_id', ''),
          v_result
        )
        on conflict (op_id) do nothing;
      exception when others then
        v_result := jsonb_build_object(
          'op_id', v_op->>'op_id',
          'status', 'rejected',
          'error', SQLERRM
        );
      end;
    end if;

    v_results := v_results || v_result;
  end loop;

  return v_results;
end;
$$;

grant execute on function public.sync_apply_op_v8(jsonb, uuid, text) to authenticated;
grant execute on function public.sync_push(uuid, text, jsonb) to authenticated;
