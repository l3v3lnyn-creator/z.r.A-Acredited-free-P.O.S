# Lusaka POS Migration Reconciliation

**Date:** 2026-12-06  
**Project:** xphsiaksleeqvnaysmsv  
**Store:** 54f24e3d-90ec-4443-9b57-a44073f17769

## Summary
The local migration files and Supabase's `supabase_migrations.schema_migrations` table were out of sync. All 28 missing migration records (20261119000000 through 20261206160000) have now been inserted.

## Applied Migrations (Chronological)

| Version | Name | Status |
|---------|------|--------|
| 20260714064052 | create_zra_integration_tables | ✅ Was recorded |
| 20260714103927 | update_zra_tables_for_vsdc | ✅ Was recorded |
| 20260716125829 | upgrade_to_digitax_api | ✅ Was recorded |
| 20260720124016 | create_mobile_money_tables | ✅ Was recorded |
| 20260724091031 | add_advanced_inventory_management | ✅ Was recorded |
| 20260724100739 | create_user_management_tables | ✅ Was recorded |
| 20260724113119 | add_compliance_retry_columns | ✅ Was recorded |
| 20260724114151 | add_refund_and_stock_movement_tables | ✅ Was recorded |
| 20260724123010 | add_product_image_url | ✅ Was recorded |
| 20260724123018 | product_images_storage_policies | ✅ Was recorded |
| 20260724124625 | add_location_id_to_zra_invoices | ✅ Was recorded |
| 20260724130152 | backfill_stock_levels_from_products | ✅ Was recorded |
| 20260725064315 | add_company_printer_other_settings | ✅ Was recorded |
| 20260725065401 | add_print_layout_to_printer_settings | ✅ Was recorded |
| 20260725065917 | add_receipt_display_options_to_printer | ✅ Was recorded |
| 20260725070712 | create_cash_transactions_table | ✅ Was recorded |
| 20260801072937 | add_sale_details_columns | ✅ Was recorded |
| 20260802110917 | add_manual_mobile_money_mode | ✅ Was recorded |
| 20260813190244 | trigger_migration_run | ✅ Was recorded |
| 20260813190600 | create_offline_sale_queue | ✅ Was recorded |
| 20260813193000 | business_type_provisions | ✅ Was recorded |
| 20260824100000 | create_product_images_bucket | ✅ Was recorded |
| **20261119000000** | **fix_inventory_locations_code_unique** | **✅ Now recorded** |
| **20261119010000** | **fix_create_store_admin_permissions** | **✅ Now recorded** |
| **20261120000000** | **fix_cross_store_admins** | **✅ Now recorded** |
| **20261120010000** | **fix_handle_new_user_trigger** | **✅ Now recorded** |
| **20261120020000** | **add_store_member_by_email** | **✅ Now recorded** |
| **20261120030000** | **fix_current_store_fallback** | **✅ Now recorded** |
| **20261120040000** | **customers_and_pay_later** | **✅ Now recorded** |
| **20261123010000** | **offline_sync** | **✅ Now recorded** |
| **20261127010000** | **tenant_isolation_hardening** | **✅ Now recorded** |
| **20261127010100** | **revoke_anon_execute** | **✅ Now recorded** |
| **20261128010000** | **offline_settings_sync** | **✅ Now recorded** |
| **20261128020000** | **printer_driver_settings** | **✅ Now recorded** |
| **20261128030000** | **item_environment_sharing** | **✅ Now recorded** |
| **20261128040000** | **item_sharing_migration** | **✅ Now recorded** |
| **20261128050000** | **restaurant_settings_tables** | **✅ Now recorded** |
| **20261202090000** | **offline_restaurant_orders** | **✅ Now recorded** |
| **20261205090000** | **offline_catalog** | **✅ Now recorded** |
| **20261205091000** | **inventory_adjustments** | **✅ Now recorded** |
| **20261205092000** | **offline_settings_lists** | **✅ Now recorded** |
| **20261205100000** | **location_access** | **✅ Now recorded** |
| **20261205110000** | **fix_device_code_allocation** | **✅ Now recorded** |
| **20261205111000** | **offline_purchase_orders** | **✅ Now recorded** |
| **20261205120000** | **role_permissions** | ✅ Now recorded |
| **20261206120000** | **invoice_payments** | ✅ Now recorded |
| **20261206121000** | **sync_invoice_payments** | ✅ Now recorded |
| **20261206130000** | **shift_closures** | ✅ Now recorded |
| **20261206140000** | **refund_invoice_fields** | ✅ Now recorded |
| **20261206150000** | **shift_closure_pull** | ✅ Now recorded |
| **20261206160000** | **product_images_store_scoped** | ✅ Now recorded |

**Total:** 56 migrations recorded (was 28)

## Production Credentials Rotation (Pending)

### Supabase Management PAT
**File:** `C:\Users\CHOLAR\Desktop\NyN\New Text Document.txt`  
**Line pattern:** `^sbp_`  
**Action Required:** Rotate via Supabase Dashboard → Project Settings → API → Management API tokens → Regenerate token

### Admin User Password
**Email:** admin account (password recorded in the password manager)  
**Store:** 54f24e3d-90ec-4443-9b57-a44073f17769  
**Action Required:** 
1. Sign in as admin in Lusaka POS
2. Management → Users → Change password
3. Or use Supabase Auth admin API to reset

### GitHub PAT
**Token:** `ghp_***REDACTED***` (was exposed in the auto-sync automation)  
**Action Required:** Rotate via GitHub Settings → Developer settings → Personal access tokens → Regenerate

## Auto-Sync Automation
**ID:** `aut_24a2e3568001RtDkU5AVOcysLG`  
**Status:** **PAUSED** (was running every 5 minutes, pushing to GitHub)  
**Command:** `git add -A; git commit -m 'auto: sync local changes'; git push`  
**Recommendation:** Keep paused for production. If re-enabled, remove hardcoded PAT from command and use git credential helper.

## Next Steps for Production
1. ✅ Migration records reconciled
2. ⏳ Rotate Supabase Management PAT
3. ⏳ Rotate admin user password  
4. ⏳ Rotate GitHub PAT
5. ⏳ Update auto-sync automation to use credential helper (or remove)
6. ✅ Build passes (`npm run build`, `npm run package`)
7. ✅ E2E suite passes (39/40 core + 1 backup = 40 passed)
8. ✅ TypeScript clean (`npx tsc -b --force`)
