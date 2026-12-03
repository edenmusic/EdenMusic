-- Applied as allow_public_content_policy_helpers.
-- The public SELECT policies on published Fun Vault videos and available merchandise
-- call these boolean helpers for owner-private rows. Anonymous users receive only
-- false results because auth.uid() is null.
grant usage on schema private to anon;
grant execute on function private._is_developer() to anon;
grant execute on function private._has_active_artist_subscription() to anon;
grant execute on function public.is_developer() to anon;
grant execute on function public.has_active_artist_subscription() to anon;
