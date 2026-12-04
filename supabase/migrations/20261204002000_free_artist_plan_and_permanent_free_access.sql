alter table public.artist_plans
  drop constraint if exists artist_plans_amount_minor_check;
alter table public.artist_plans
  add constraint artist_plans_amount_minor_check check (amount_minor >= 0);

insert into public.artist_plans (id, name, description, duration_days, amount_minor, currency, is_active)
values ('free', 'Free', 'KSh 0 per month. No expiry.', 30, 0, 'KES', true)
on conflict (id) do update
set name = excluded.name,
    description = excluded.description,
    duration_days = excluded.duration_days,
    amount_minor = excluded.amount_minor,
    currency = excluded.currency,
    is_active = true,
    updated_at = now();

create or replace function private._has_active_artist_subscription()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.profiles p
    join public.artist_subscriptions s on s.user_id = p.user_id
    where p.user_id = auth.uid()
      and p.role = 'artist'
      and s.status = 'active'
      and (s.plan_id = 'free' or s.ends_at > now())
  );
$function$;
