-- Persist the split-tender breakdown on the invoice.
--
-- sync_apply_op_v5 inserts zra_invoices with an explicit column list that
-- predates the `payments` column, so a split sale reached the server with an
-- empty breakdown. v7 runs the existing logic unchanged, then writes the
-- tender lines from the payload onto the invoice it just created.
--
-- Additive and idempotent: re-running only replaces the same invoice's
-- payments with the same array.

create or replace function public.sync_apply_op_v7(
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
  v_result jsonb;
  v_payload jsonb := coalesce(p_op->'payload', '{}'::jsonb);
  v_payments jsonb;
begin
  v_result := public.sync_apply_op_v6(p_op, p_store_id, p_device_id);

  if coalesce(p_op->>'entity', '') = 'invoice'
     and coalesce(p_op->>'op', 'insert') = 'insert'
     and (v_payload ? 'payments')
     and coalesce(v_result->>'status', '') in ('applied', 'duplicate') then
    v_payments := v_payload->'payments';
    if jsonb_typeof(v_payments) = 'array' then
      update public.zra_invoices
      set payments = v_payments,
          updated_at = now()
      where store_id = p_store_id
        and (
          (nullif(v_result->>'server_id', '') is not null
            and id = (v_result->>'server_id')::uuid)
          or (nullif(v_payload->>'localid', '') is not null
            and localid = v_payload->>'localid')
        );
    end if;
  end if;

  return v_result;
end;
$$;

-- ── Route sync_push through v7 ──────────────────────────────────────────────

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
        v_result := public.sync_apply_op_v7(v_op, p_store_id, p_device_id)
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

grant execute on function public.sync_apply_op_v7(jsonb, uuid, text) to authenticated;
grant execute on function public.sync_push(uuid, text, jsonb) to authenticated;
