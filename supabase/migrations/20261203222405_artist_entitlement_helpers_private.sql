-- Applied as artist_entitlement_helpers_private.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;
create or replace function private._is_developer()
returns boolean language sql stable security definer set search_path = ''
as $function$
  select exists (select 1 from public.profiles p where p.user_id=auth.uid() and p.role='developer');
$function$;
create or replace function private._has_active_artist_subscription()
returns boolean language sql stable security definer set search_path = ''
as $function$
  select exists (
    select 1 from public.profiles p
    join public.artist_subscriptions s on s.user_id=p.user_id
    where p.user_id=auth.uid() and p.role='artist' and s.status='active' and s.ends_at>now()
  );
$function$;
revoke all on function private._is_developer() from public, anon;
revoke all on function private._has_active_artist_subscription() from public, anon;
grant execute on function private._is_developer() to authenticated, service_role;
grant execute on function private._has_active_artist_subscription() to authenticated, service_role;
create or replace function public.is_developer()
returns boolean language sql stable security invoker set search_path = ''
as $function$ select private._is_developer(); $function$;
create or replace function public.has_active_artist_subscription()
returns boolean language sql stable security invoker set search_path = ''
as $function$ select private._has_active_artist_subscription(); $function$;
revoke all on function public.is_developer() from public, anon;
revoke all on function public.has_active_artist_subscription() from public, anon;
grant execute on function public.is_developer() to authenticated, service_role;
grant execute on function public.has_active_artist_subscription() to authenticated, service_role;
