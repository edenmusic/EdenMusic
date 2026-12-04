create or replace function public.record_music_play(p_song_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_owner_id uuid;
  v_rows integer;
begin
  if v_user_id is null then
    raise exception 'Sign in to save listening history';
  end if;

  select s.owner_id into v_owner_id
  from public.song s
  join public.profiles p on p.user_id = s.owner_id and p.role = 'artist'
  where s.id = p_song_id;

  if v_owner_id is null then
    raise exception 'Song is not part of the EdenMusic artist catalogue';
  end if;

  insert into public.music_recently_played(user_id, song_id, played_at)
  values (v_user_id, p_song_id, now())
  on conflict (user_id, song_id)
  do update set played_at = excluded.played_at
  where public.music_recently_played.played_at < now() - interval '30 seconds';

  get diagnostics v_rows = row_count;
  if v_rows > 0 then
    update public.song
      set play_count = play_count + 1
      where id = p_song_id and owner_id = v_owner_id;
  end if;
end;
$function$;
revoke all on function public.record_music_play(uuid) from public, anon;
grant execute on function public.record_music_play(uuid) to authenticated;
