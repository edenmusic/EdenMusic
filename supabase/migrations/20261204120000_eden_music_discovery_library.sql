alter table public.song
  add column if not exists album_title text,
  add column if not exists genre text not null default 'R&B',
  add column if not exists release_date date,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists play_count bigint not null default 0 check (play_count >= 0);
create index if not exists song_music_trending_idx on public.song (play_count desc, created_at desc);
create index if not exists song_music_release_idx on public.song (release_date desc nulls last, created_at desc);
create table if not exists public.music_liked_songs (
  user_id uuid not null references auth.users(id) on delete cascade,
  song_id uuid not null references public.song(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, song_id)
);
create table if not exists public.music_playlists (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 80),
  description text not null default '',
  is_public boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.music_playlist_songs (
  playlist_id uuid not null references public.music_playlists(id) on delete cascade,
  song_id uuid not null references public.song(id) on delete cascade,
  position integer not null default 0,
  added_at timestamptz not null default now(),
  primary key (playlist_id, song_id)
);
create table if not exists public.music_recently_played (
  user_id uuid not null references auth.users(id) on delete cascade,
  song_id uuid not null references public.song(id) on delete cascade,
  played_at timestamptz not null default now(),
  primary key (user_id, song_id)
);
create index if not exists music_playlists_owner_idx on public.music_playlists(owner_id, updated_at desc);
create index if not exists music_playlist_songs_order_idx on public.music_playlist_songs(playlist_id, position, added_at);
create index if not exists music_recently_played_user_idx on public.music_recently_played(user_id, played_at desc);
alter table public.music_liked_songs enable row level security;
alter table public.music_playlists enable row level security;
alter table public.music_playlist_songs enable row level security;
alter table public.music_recently_played enable row level security;
grant select, insert, delete on public.music_liked_songs to authenticated;
grant select, insert, update, delete on public.music_playlists to authenticated;
grant select, insert, delete on public.music_playlist_songs to authenticated;
grant select, insert, update, delete on public.music_recently_played to authenticated;
create policy "Users manage their own liked songs" on public.music_liked_songs for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Users manage their own playlists" on public.music_playlists for all to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "Users manage songs in their playlists" on public.music_playlist_songs for all to authenticated using (exists (select 1 from public.music_playlists p where p.id = playlist_id and p.owner_id = (select auth.uid()))) with check (exists (select 1 from public.music_playlists p where p.id = playlist_id and p.owner_id = (select auth.uid())));
create policy "Users manage their recently played music" on public.music_recently_played for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create or replace function public.record_music_play(p_song_id uuid)
returns void language plpgsql security definer set search_path = ''
as $function$
declare v_user_id uuid := auth.uid();
begin
  if v_user_id is null then raise exception 'Sign in to save listening history'; end if;
  update public.song set play_count = play_count + 1 where id = p_song_id;
  if not found then raise exception 'Song not found'; end if;
  insert into public.music_recently_played(user_id, song_id, played_at)
  values (v_user_id, p_song_id, now())
  on conflict (user_id, song_id) do update set played_at = excluded.played_at;
end;
$function$;
revoke all on function public.record_music_play(uuid) from public, anon;
grant execute on function public.record_music_play(uuid) to authenticated;
