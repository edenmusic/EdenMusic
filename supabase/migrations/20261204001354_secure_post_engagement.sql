-- Keep post engagement limited to published posts.
drop policy if exists "Accounts can like posts as themselves" on public.account_post_likes;
create policy "Accounts can like posts as themselves" on public.account_post_likes
for insert to authenticated with check (
  user_id = auth.uid()
  and exists (select 1 from public.account_posts p where p.id = post_id and p.is_published = true)
);
drop policy if exists "Accounts can comment as themselves" on public.account_post_comments;
create policy "Accounts can comment as themselves" on public.account_post_comments
for insert to authenticated with check (
  user_id = auth.uid()
  and exists (select 1 from public.account_posts p where p.id = post_id and p.is_published = true)
);