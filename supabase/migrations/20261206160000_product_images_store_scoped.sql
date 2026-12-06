-- Scope product-image writes to the store that owns the folder.
--
-- Images are uploaded to `product-images/<store_id>/<uuid>.<ext>`. The old
-- policies let any signed-in user write any object in the bucket, so a member
-- of one store could overwrite another store's image. Reads stay public (the
-- bucket is public and product images are shown on the register), but inserts,
-- updates and deletes now require the first path segment to be a store the
-- caller belongs to.
--
-- Existing images at the bucket root remain readable; they are simply no
-- longer writable. New uploads always use the store folder.
--
-- Additive and idempotent.

drop policy if exists "read_product_images" on storage.objects;
create policy "read_product_images" on storage.objects for select
  to anon, authenticated using (bucket_id = 'product-images');

drop policy if exists "upload_product_images" on storage.objects;
create policy "upload_product_images" on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'product-images'
    and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and public.is_store_member(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "update_product_images" on storage.objects;
create policy "update_product_images" on storage.objects for update
  to authenticated
  using (
    bucket_id = 'product-images'
    and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and public.is_store_member(((storage.foldername(name))[1])::uuid)
  )
  with check (
    bucket_id = 'product-images'
    and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and public.is_store_member(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "delete_product_images" on storage.objects;
create policy "delete_product_images" on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'product-images'
    and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and public.is_store_member(((storage.foldername(name))[1])::uuid)
  );
