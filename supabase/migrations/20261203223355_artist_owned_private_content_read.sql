-- Applied as artist_owned_private_content_read.
drop policy if exists "Anyone can view published Fun Vault videos" on public.fun_vault_videos;
create policy "Anyone can view published Fun Vault videos" on public.fun_vault_videos
for select to public
using (
  is_published = true
  or public.is_developer()
  or (public.has_active_artist_subscription() and owner_id = (select auth.uid()))
);
drop policy if exists "Anyone can view available merchandise" on public.merchandise;
create policy "Anyone can view available merchandise" on public.merchandise
for select to public
using (
  is_available = true
  or public.is_developer()
  or (public.has_active_artist_subscription() and owner_id = (select auth.uid()))
);
