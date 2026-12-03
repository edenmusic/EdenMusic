-- Remove the Developer role. All Artist accounts use one subscription entitlement model.
drop policy if exists "Artist owners and developers can insert songs" on public.song;
drop policy if exists "Artist owners and developers can update songs" on public.song;
drop policy if exists "Artist owners and developers can delete songs" on public.song;
drop policy if exists "Artist owners and developers can upload Fun Vault videos" on public.fun_vault_videos;
drop policy if exists "Artist owners and developers can update Fun Vault videos" on public.fun_vault_videos;
drop policy if exists "Artist owners and developers can delete Fun Vault videos" on public.fun_vault_videos;
drop policy if exists "Artist owners and developers can insert merchandise" on public.merchandise;
drop policy if exists "Artist owners and developers can update merchandise" on public.merchandise;
drop policy if exists "Artist owners and developers can delete merchandise" on public.merchandise;
drop policy if exists "Artist owners and developers can create live events" on public.live_events;
drop policy if exists "Artist owners and developers can update live events" on public.live_events;
drop policy if exists "Artist owners and developers can delete live events" on public.live_events;
drop policy if exists "Artist owners and developers can create upcoming events" on public.upcoming_events;
drop policy if exists "Artist owners and developers can update upcoming events" on public.upcoming_events;
drop policy if exists "Artist owners and developers can delete upcoming events" on public.upcoming_events;
drop policy if exists "Artists and developers can upload songs" on storage.objects;
drop policy if exists "Artists and developers can update songs" on storage.objects;
drop policy if exists "Artists and developers can delete songs" on storage.objects;
drop policy if exists "Artists and developers can upload Fun Vault files" on storage.objects;
drop policy if exists "Artists and developers can update Fun Vault files" on storage.objects;
drop policy if exists "Artists and developers can delete Fun Vault files" on storage.objects;
drop policy if exists "Artists and developers can upload merchandise images" on storage.objects;
drop policy if exists "Artists and developers can update merchandise images" on storage.objects;
drop policy if exists "Artists and developers can delete merchandise images" on storage.objects;
drop policy if exists "Anyone can view published Fun Vault videos" on public.fun_vault_videos;
drop policy if exists "Anyone can view available merchandise" on public.merchandise;
drop policy if exists "Developer can update app config" on public.app_config;
drop policy if exists "Developers can update linked account content" on public.linked_account_content;

alter table public.linked_account_content add column if not exists owner_id uuid references auth.users(id) on delete set null;
update public.linked_account_content set owner_id=(select user_id from public.profiles where role='developer' order by user_id limit 1) where owner_id is null;
create index if not exists linked_account_content_owner_idx on public.linked_account_content(owner_id);
create policy "Artists can update their linked account content" on public.linked_account_content for update to authenticated
using (public.has_active_artist_subscription() and owner_id=(select auth.uid()))
with check (public.has_active_artist_subscription() and owner_id=(select auth.uid()));

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles disable trigger prevent_profile_role_change_trigger;
update public.profiles set role='artist' where role='developer';
alter table public.profiles enable trigger prevent_profile_role_change_trigger;
alter table public.profiles add constraint profiles_role_check check (role in ('fan','artist'));

drop function if exists public.is_developer();
drop function if exists private._is_developer();

create policy "Artist owners can insert songs" on public.song for insert to authenticated with check (public.has_active_artist_subscription() and owner_id=(select auth.uid()));
create policy "Artist owners can update songs" on public.song for update to authenticated using (public.has_active_artist_subscription() and owner_id=(select auth.uid())) with check (public.has_active_artist_subscription() and owner_id=(select auth.uid()));
create policy "Artist owners can delete songs" on public.song for delete to authenticated using (public.has_active_artist_subscription() and owner_id=(select auth.uid()));
create policy "Artist owners can upload Fun Vault videos" on public.fun_vault_videos for insert to authenticated with check (public.has_active_artist_subscription() and owner_id=(select auth.uid()));
create policy "Artist owners can update Fun Vault videos" on public.fun_vault_videos for update to authenticated using (public.has_active_artist_subscription() and owner_id=(select auth.uid())) with check (public.has_active_artist_subscription() and owner_id=(select auth.uid()));
create policy "Artist owners can delete Fun Vault videos" on public.fun_vault_videos for delete to authenticated using (public.has_active_artist_subscription() and owner_id=(select auth.uid()));
create policy "Anyone can view published Fun Vault videos" on public.fun_vault_videos for select to anon, authenticated using (is_published=true or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));
create policy "Artist owners can insert merchandise" on public.merchandise for insert to authenticated with check (public.has_active_artist_subscription() and owner_id=(select auth.uid()));
create policy "Artist owners can update merchandise" on public.merchandise for update to authenticated using (public.has_active_artist_subscription() and owner_id=(select auth.uid())) with check (public.has_active_artist_subscription() and owner_id=(select auth.uid()));
create policy "Artist owners can delete merchandise" on public.merchandise for delete to authenticated using (public.has_active_artist_subscription() and owner_id=(select auth.uid()));
create policy "Anyone can view available merchandise" on public.merchandise for select to anon, authenticated using (is_available=true or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));
create policy "Artist owners can create live events" on public.live_events for insert to authenticated with check (public.has_active_artist_subscription() and owner_id=(select auth.uid()));
create policy "Artist owners can update live events" on public.live_events for update to authenticated using (public.has_active_artist_subscription() and owner_id=(select auth.uid())) with check (public.has_active_artist_subscription() and owner_id=(select auth.uid()));
create policy "Artist owners can delete live events" on public.live_events for delete to authenticated using (public.has_active_artist_subscription() and owner_id=(select auth.uid()));
create policy "Artist owners can create upcoming events" on public.upcoming_events for insert to authenticated with check (public.has_active_artist_subscription() and owner_id=(select auth.uid()));
create policy "Artist owners can update upcoming events" on public.upcoming_events for update to authenticated using (public.has_active_artist_subscription() and owner_id=(select auth.uid())) with check (public.has_active_artist_subscription() and owner_id=(select auth.uid()));
create policy "Artist owners can delete upcoming events" on public.upcoming_events for delete to authenticated using (public.has_active_artist_subscription() and owner_id=(select auth.uid()));

create policy "Artists can upload songs" on storage.objects for insert to authenticated with check (bucket_id='songs' and public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy "Artists can update songs" on storage.objects for update to authenticated using (bucket_id='songs' and public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text) with check (bucket_id='songs' and public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy "Artists can delete songs" on storage.objects for delete to authenticated using (bucket_id='songs' and public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy "Artists can upload Fun Vault files" on storage.objects for insert to authenticated with check (bucket_id='fun-vault-videos' and public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy "Artists can update Fun Vault files" on storage.objects for update to authenticated using (bucket_id='fun-vault-videos' and public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text) with check (bucket_id='fun-vault-videos' and public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy "Artists can delete Fun Vault files" on storage.objects for delete to authenticated using (bucket_id='fun-vault-videos' and public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy "Artists can upload merchandise images" on storage.objects for insert to authenticated with check (bucket_id='merchandise' and public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy "Artists can update merchandise images" on storage.objects for update to authenticated using (bucket_id='merchandise' and public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text) with check (bucket_id='merchandise' and public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy "Artists can delete merchandise images" on storage.objects for delete to authenticated using (bucket_id='merchandise' and public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text);

drop policy if exists "Developer can upload profile avatars" on storage.objects;
create policy "Users can upload profile avatars" on storage.objects for insert to authenticated with check (bucket_id='profiles-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);

create or replace function public.activate_artist_subscription(p_reference text,p_verified_amount_minor bigint,p_verified_currency text,p_paystack_transaction_id text default null)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_payment public.artist_payments%rowtype; v_now timestamptz:=clock_timestamp(); v_role text; v_subscription public.artist_subscriptions%rowtype;
begin
 if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'Only the payment verification service can activate subscriptions'; end if;
 select * into v_payment from public.artist_payments where reference=p_reference for update;
 if not found then raise exception 'Artist payment reference was not found'; end if;
 if v_payment.status='success' then
  select * into v_subscription from public.artist_subscriptions where user_id=v_payment.user_id;
  return jsonb_build_object('success',true,'already_processed',true,'role',(select p.role from public.profiles p where p.user_id=v_payment.user_id),'subscription_status',v_subscription.status,'ends_at',v_subscription.ends_at);
 end if;
 if v_payment.status<>'pending' then raise exception 'This payment is not pending'; end if;
 if v_payment.amount_minor<>p_verified_amount_minor or upper(v_payment.currency)<>upper(p_verified_currency) then raise exception 'Verified payment amount or currency does not match the pending payment'; end if;
 select role into v_role from public.profiles where user_id=v_payment.user_id for update;
 if v_role is null then raise exception 'Account profile was not found'; end if;
 if v_role not in ('fan','artist') then raise exception 'Account role is not eligible for Artist access'; end if;
 update public.artist_payments set status='success',paystack_transaction_id=coalesce(p_paystack_transaction_id,paystack_transaction_id),verified_at=v_now,updated_at=v_now where id=v_payment.id;
 insert into public.artist_subscriptions(user_id,plan_id,status,started_at,ends_at,updated_at) values(v_payment.user_id,v_payment.plan_id,'active',v_now,v_now+make_interval(days=>v_payment.duration_days),v_now)
 on conflict(user_id) do update set plan_id=excluded.plan_id,status='active',started_at=case when public.artist_subscriptions.status='active' and public.artist_subscriptions.ends_at>v_now then public.artist_subscriptions.started_at else v_now end,ends_at=greatest(coalesce(public.artist_subscriptions.ends_at,v_now),v_now)+make_interval(days=>v_payment.duration_days),updated_at=v_now;
 update public.profiles set role='artist' where user_id=v_payment.user_id and role='fan';
 select * into v_subscription from public.artist_subscriptions where user_id=v_payment.user_id;
 return jsonb_build_object('success',true,'already_processed',false,'role',(select p.role from public.profiles p where p.user_id=v_payment.user_id),'subscription_status',v_subscription.status,'ends_at',v_subscription.ends_at);
end;
$function$;
revoke all on function public.activate_artist_subscription(text,bigint,text,text) from public,anon,authenticated;
grant execute on function public.activate_artist_subscription(text,bigint,text,text) to service_role;
