-- Applied to Supabase project kokjxhgnguskgioeqhul as artist_subscription_architecture_security.
create table if not exists public.artist_plans (
  id text primary key,
  name text not null,
  description text not null default '',
  duration_days integer not null check (duration_days > 0),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null default 'KES' check (currency ~ '^[A-Z]{3}$'),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.artist_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  plan_id text not null references public.artist_plans(id),
  status text not null default 'pending' check (status in ('pending','active','expired','cancelled')),
  started_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint artist_subscriptions_dates_check check (ends_at is null or started_at is null or ends_at > started_at)
);
create table if not exists public.artist_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id text not null references public.artist_plans(id),
  reference text not null unique,
  amount_minor bigint not null check (amount_minor > 0),
  duration_days integer not null check (duration_days > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'pending' check (status in ('pending','success','failed','abandoned','reversed','refunded')),
  paystack_transaction_id text,
  authorization_url text,
  access_code text,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists artist_payments_user_created_idx on public.artist_payments(user_id, created_at desc);
create index if not exists artist_subscriptions_status_ends_idx on public.artist_subscriptions(status, ends_at);

alter table public.profiles alter column role set default 'fan';
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('fan','artist','developer'));
drop policy if exists "Users can create their own pending artist profile" on public.profiles;

create or replace function public.prevent_profile_role_change()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if new.role is distinct from old.role
     and coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Profile role cannot be changed from the client';
  end if;
  return new;
end;
$function$;
drop trigger if exists prevent_profile_role_change_trigger on public.profiles;
create trigger prevent_profile_role_change_trigger before update on public.profiles
for each row execute function public.prevent_profile_role_change();

create or replace function public.is_developer()
returns boolean language sql stable security definer set search_path = ''
as $function$
  select exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.role = 'developer');
$function$;
create or replace function public.has_active_artist_subscription()
returns boolean language sql stable security definer set search_path = ''
as $function$
  select exists (
    select 1 from public.profiles p
    join public.artist_subscriptions s on s.user_id = p.user_id
    where p.user_id = auth.uid() and p.role = 'artist'
      and s.status = 'active' and s.ends_at > now()
  );
$function$;
revoke all on function public.is_developer() from public, anon;
revoke all on function public.has_active_artist_subscription() from public, anon;
grant execute on function public.is_developer() to authenticated, service_role;
grant execute on function public.has_active_artist_subscription() to authenticated, service_role;

alter table public.song add column if not exists owner_id uuid references auth.users(id) on delete set null default auth.uid();
alter table public.fun_vault_videos add column if not exists owner_id uuid references auth.users(id) on delete set null default auth.uid();
alter table public.merchandise add column if not exists owner_id uuid references auth.users(id) on delete set null default auth.uid();
alter table public.live_events add column if not exists owner_id uuid references auth.users(id) on delete set null default auth.uid();
alter table public.upcoming_events add column if not exists owner_id uuid references auth.users(id) on delete set null default auth.uid();
update public.song set owner_id=(select user_id from public.profiles where role='developer' order by user_id limit 1) where owner_id is null;
update public.fun_vault_videos set owner_id=(select user_id from public.profiles where role='developer' order by user_id limit 1) where owner_id is null;
update public.merchandise set owner_id=(select user_id from public.profiles where role='developer' order by user_id limit 1) where owner_id is null;
update public.live_events set owner_id=(select user_id from public.profiles where role='developer' order by user_id limit 1) where owner_id is null;
update public.upcoming_events set owner_id=(select user_id from public.profiles where role='developer' order by user_id limit 1) where owner_id is null;

alter table public.artist_plans enable row level security;
alter table public.artist_subscriptions enable row level security;
alter table public.artist_payments enable row level security;
revoke all on public.artist_plans, public.artist_subscriptions, public.artist_payments from anon, authenticated;
grant select on public.artist_plans to anon, authenticated;
grant select on public.artist_subscriptions, public.artist_payments to authenticated;
grant all on public.artist_plans, public.artist_subscriptions, public.artist_payments to service_role;

drop policy if exists "Anyone can view active artist plans" on public.artist_plans;
create policy "Anyone can view active artist plans" on public.artist_plans for select to anon, authenticated using (is_active = true);
drop policy if exists "Users can read their own artist subscription" on public.artist_subscriptions;
create policy "Users can read their own artist subscription" on public.artist_subscriptions for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "Users can read their own artist payments" on public.artist_payments;
create policy "Users can read their own artist payments" on public.artist_payments for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.activate_artist_subscription(
  p_reference text, p_verified_amount_minor bigint, p_verified_currency text, p_paystack_transaction_id text default null
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_payment public.artist_payments%rowtype;
  v_now timestamptz := clock_timestamp();
  v_role text;
  v_subscription public.artist_subscriptions%rowtype;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Only the payment verification service can activate subscriptions';
  end if;
  select * into v_payment from public.artist_payments where reference=p_reference for update;
  if not found then raise exception 'Artist payment reference was not found'; end if;
  if v_payment.status='success' then
    select * into v_subscription from public.artist_subscriptions where user_id=v_payment.user_id;
    return jsonb_build_object('success',true,'already_processed',true,
      'role',(select p.role from public.profiles p where p.user_id=v_payment.user_id),
      'subscription_status',v_subscription.status,'ends_at',v_subscription.ends_at);
  end if;
  if v_payment.status <> 'pending' then raise exception 'This payment is not pending'; end if;
  if v_payment.amount_minor <> p_verified_amount_minor
     or upper(v_payment.currency) <> upper(p_verified_currency) then
    raise exception 'Verified payment amount or currency does not match the pending payment';
  end if;
  select role into v_role from public.profiles where user_id=v_payment.user_id for update;
  if v_role is null then raise exception 'Account profile was not found'; end if;
  if v_role not in ('fan','artist','developer') then raise exception 'Account role is not eligible for Artist access'; end if;
  update public.artist_payments set status='success',
    paystack_transaction_id=coalesce(p_paystack_transaction_id,paystack_transaction_id),
    verified_at=v_now,updated_at=v_now where id=v_payment.id;
  insert into public.artist_subscriptions(user_id,plan_id,status,started_at,ends_at,updated_at)
  values(v_payment.user_id,v_payment.plan_id,'active',v_now,v_now+make_interval(days=>v_payment.duration_days),v_now)
  on conflict(user_id) do update set
    plan_id=excluded.plan_id,status='active',
    started_at=case when public.artist_subscriptions.status='active' and public.artist_subscriptions.ends_at>v_now
      then public.artist_subscriptions.started_at else v_now end,
    ends_at=greatest(coalesce(public.artist_subscriptions.ends_at,v_now),v_now)+make_interval(days=>v_payment.duration_days),
    updated_at=v_now;
  update public.profiles set role='artist' where user_id=v_payment.user_id and role='fan';
  select * into v_subscription from public.artist_subscriptions where user_id=v_payment.user_id;
  return jsonb_build_object('success',true,'already_processed',false,
    'role',(select p.role from public.profiles p where p.user_id=v_payment.user_id),
    'subscription_status',v_subscription.status,'ends_at',v_subscription.ends_at);
end;
$function$;
revoke all on function public.activate_artist_subscription(text,bigint,text,text) from public, anon, authenticated;
grant execute on function public.activate_artist_subscription(text,bigint,text,text) to service_role;

drop policy if exists "Developer can insert songs" on public.song;
drop policy if exists "Developer can update songs" on public.song;
drop policy if exists "Developer can delete songs" on public.song;
create policy "Artist owners and developers can insert songs" on public.song for insert to authenticated
with check (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));
create policy "Artist owners and developers can update songs" on public.song for update to authenticated
using (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())))
with check (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));
create policy "Artist owners and developers can delete songs" on public.song for delete to authenticated
using (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));

drop policy if exists "Developer can upload Fun Vault videos" on public.fun_vault_videos;
drop policy if exists "Developer can update Fun Vault videos" on public.fun_vault_videos;
drop policy if exists "Developer can delete Fun Vault videos" on public.fun_vault_videos;
create policy "Artist owners and developers can upload Fun Vault videos" on public.fun_vault_videos for insert to authenticated
with check (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));
create policy "Artist owners and developers can update Fun Vault videos" on public.fun_vault_videos for update to authenticated
using (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())))
with check (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));
create policy "Artist owners and developers can delete Fun Vault videos" on public.fun_vault_videos for delete to authenticated
using (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));

drop policy if exists "Developer can insert merchandise" on public.merchandise;
drop policy if exists "Developer can update merchandise" on public.merchandise;
drop policy if exists "Developer can delete merchandise" on public.merchandise;
create policy "Artist owners and developers can insert merchandise" on public.merchandise for insert to authenticated
with check (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));
create policy "Artist owners and developers can update merchandise" on public.merchandise for update to authenticated
using (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())))
with check (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));
create policy "Artist owners and developers can delete merchandise" on public.merchandise for delete to authenticated
using (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));

drop policy if exists "Developer can create live events" on public.live_events;
drop policy if exists "Developer can update live events" on public.live_events;
drop policy if exists "Developer can delete live events" on public.live_events;
create policy "Artist owners and developers can create live events" on public.live_events for insert to authenticated
with check (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));
create policy "Artist owners and developers can update live events" on public.live_events for update to authenticated
using (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())))
with check (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));
create policy "Artist owners and developers can delete live events" on public.live_events for delete to authenticated
using (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));

drop policy if exists "Developers can create upcoming events" on public.upcoming_events;
drop policy if exists "Developers can update upcoming events" on public.upcoming_events;
drop policy if exists "Developers can delete upcoming events" on public.upcoming_events;
create policy "Artist owners and developers can create upcoming events" on public.upcoming_events for insert to authenticated
with check (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));
create policy "Artist owners and developers can update upcoming events" on public.upcoming_events for update to authenticated
using (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())))
with check (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));
create policy "Artist owners and developers can delete upcoming events" on public.upcoming_events for delete to authenticated
using (public.is_developer() or (public.has_active_artist_subscription() and owner_id=(select auth.uid())));

drop policy if exists "Developer can upload songs" on storage.objects;
drop policy if exists "Developer can update songs" on storage.objects;
drop policy if exists "Developer can delete songs" on storage.objects;
create policy "Artists and developers can upload songs" on storage.objects for insert to authenticated
with check (bucket_id='songs' and (public.is_developer() or (public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text)));
create policy "Artists and developers can update songs" on storage.objects for update to authenticated
using (bucket_id='songs' and (public.is_developer() or (public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text)))
with check (bucket_id='songs' and (public.is_developer() or (public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text)));
create policy "Artists and developers can delete songs" on storage.objects for delete to authenticated
using (bucket_id='songs' and (public.is_developer() or (public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text)));

drop policy if exists "Developer can upload Fun Vault files" on storage.objects;
drop policy if exists "Developer can update Fun Vault files" on storage.objects;
drop policy if exists "Developer can delete Fun Vault files" on storage.objects;
create policy "Artists and developers can upload Fun Vault files" on storage.objects for insert to authenticated
with check (bucket_id='fun-vault-videos' and (public.is_developer() or (public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text)));
create policy "Artists and developers can update Fun Vault files" on storage.objects for update to authenticated
using (bucket_id='fun-vault-videos' and (public.is_developer() or (public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text)))
with check (bucket_id='fun-vault-videos' and (public.is_developer() or (public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text)));
create policy "Artists and developers can delete Fun Vault files" on storage.objects for delete to authenticated
using (bucket_id='fun-vault-videos' and (public.is_developer() or (public.has_active_artist_subscription() and (storage.foldername(name))[1]=(select auth.uid())::text)));
