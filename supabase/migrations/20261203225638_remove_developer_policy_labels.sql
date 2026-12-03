-- Remove historical Developer labels from self-owned artist social-link policies.
drop policy if exists "Developer can add artist social links" on public.profile_social_links;
drop policy if exists "Developer can delete artist social links" on public.profile_social_links;
drop policy if exists "Developer can delete social links" on public.profile_social_links;
drop policy if exists "Developer can insert social links" on public.profile_social_links;
drop policy if exists "Developer can update artist social links" on public.profile_social_links;
drop policy if exists "Developer can update social links" on public.profile_social_links;
create policy "Users can insert their own artist social links" on public.profile_social_links
for insert to authenticated with check (profile_user_id=(select auth.uid()));
create policy "Users can update their own artist social links" on public.profile_social_links
for update to authenticated using (profile_user_id=(select auth.uid()))
with check (profile_user_id=(select auth.uid()));
create policy "Users can delete their own artist social links" on public.profile_social_links
for delete to authenticated using (profile_user_id=(select auth.uid()));
