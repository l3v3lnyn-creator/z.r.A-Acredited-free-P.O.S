-- Persist refund / credit-note linkage on the invoice.
--
-- sync_apply_op_v5..v8 insert zra_invoices with a fixed column list that
-- predates `refund_reason` and `original_invoice_id`, so a credit note reached
-- the server without a link back to the sale it reverses. v9 runs the existing
-- logic unchanged, then fills those two columns from the payload.
--
-- Additive and idempotent: re-running only rewrites the same values.

create or replace function public.sync_apply_op_v9(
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
  v_original uuid;
begin
  v_result := public.sync_apply_op_v8(p_op, p_store_id, p_device_id);

  if coalesce(p_op->>'entity', '') = 'invoice'
     and coalesce(p_op->>'op', 'insert') = 'insert'
     and coalesce((v_payload->>'refund')::boolean, false) then
    -- Only link to a sale that actually exists on this store; otherwise the
    -- foreign key would reject the whole op and the refund would never land.
    v_original := nullif(v_payload->>'original_invoice_id', '')::uuid;
    if v_original is not null and not exists (
      select 1 from public.zra_invoices o
      where o.id = v_original and o.store_id = p_store_id
    ) then
      v_original := null;
    end if;

    update public.zra_invoices zi
       set refund = true,
           refund_reason = nullif(v_payload->>'refund_reason', ''),
           original_invoice_id = v_original,
           kind = coalesce(nullif(v_payload->>'kind', ''), zi.kind),
           updated_at = now()
     where zi.store_id = p_store_id
       and zi.localid = nullif(v_payload->>'localid', '');
  end if;

  return v_result;
end;
$$;

-- ── Route sync_push through v9 ──────────────────────────────────────────────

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
        v_result := public.sync_apply_op_v9(v_op, p_store_id, p_device_id)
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

grant execute on function public.sync_apply_op_v9(jsonb, uuid, text) to authenticated;
grant execute on function public.sync_push(uuid, text, jsonb) to authenticated;
