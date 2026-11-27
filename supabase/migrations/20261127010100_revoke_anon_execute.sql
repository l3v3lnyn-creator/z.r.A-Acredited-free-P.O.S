-- Follow-up to 20261127010000_tenant_isolation_hardening.sql
--
-- Supabase grants EXECUTE on functions to `anon` and `authenticated`
-- explicitly, so `REVOKE ... FROM PUBLIC` does not remove the anon grant.
-- This revokes the explicit anon grants on every write RPC.

begin;

revoke execute on function public.sync_push(uuid, text, jsonb)                             from anon;
revoke execute on function public.sync_pull(uuid, jsonb, integer)                          from anon;
revoke execute on function public.sync_pull_table(uuid, text, timestamptz, uuid, integer)  from anon;
revoke execute on function public.record_sale(jsonb, boolean)                              from anon;
revoke execute on function public.apply_sale_stock(uuid)                                   from anon;
revoke execute on function public.apply_stock_movement(jsonb)                              from anon;
revoke execute on function public.reserve_receipt_block(uuid, text, integer)               from anon;
revoke execute on function public.soft_delete_invoice(uuid)                                from anon;
revoke execute on function public.update_receipt_meta(uuid, text, text)                    from anon;
revoke execute on function public.add_store_member_by_email(uuid, text, text)              from anon;
revoke execute on function public.register_device(uuid, text, text)                        from anon;
revoke execute on function public.create_store(text, text, text)                           from anon;
revoke execute on function public.set_active_store(uuid)                                   from anon;
revoke execute on function public.ensure_user_profile()                                    from anon;
revoke execute on function public.seed_store_defaults(uuid, text, text, text)              from anon;
revoke execute on function public.handle_new_user()                                        from anon;

commit;
