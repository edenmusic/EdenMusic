-- Applied as artist_merchandise_storage_access.
drop policy if exists "Artists and developers can upload merchandise images" on storage.objects;
drop policy if exists "Artists and developers can update merchandise images" on storage.objects;
drop policy if exists "Artists and developers can delete merchandise images" on storage.objects;
create policy "Artists and developers can upload merchandise images" on storage.objects for insert to authenticated
with check (bucket_id='merchandise' and (public.is_developer() or (public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text)));
create policy "Artists and developers can update merchandise images" on storage.objects for update to authenticated
using (bucket_id='merchandise' and (public.is_developer() or (public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text)))
with check (bucket_id='merchandise' and (public.is_developer() or (public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text)));
create policy "Artists and developers can delete merchandise images" on storage.objects for delete to authenticated
using (bucket_id='merchandise' and (public.is_developer() or (public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text)));
