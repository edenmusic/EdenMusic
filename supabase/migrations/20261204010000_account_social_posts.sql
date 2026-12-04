-- Eden Music account posts: available to Fan and Artist accounts.
create table if not exists public.account_posts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(user_id) on delete cascade,
  media_type text not null check (media_type in ('image','video')),
  media_urls text[] not null,
  caption text not null default '' check (char_length(caption) <= 2200),
  song_id uuid references public.song(id) on delete set null,
  is_published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint account_posts_media_count check (
    (media_type = 'video' and cardinality(media_urls) = 1) or
    (media_type = 'image' and cardinality(media_urls) between 1 and 10)
  )
);
create index if not exists account_posts_created_at_idx on public.account_posts (created_at desc);
create index if not exists account_posts_owner_created_idx on public.account_posts (owner_id, created_at desc);

create table if not exists public.account_post_likes (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.account_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (post_id, user_id)
);
create index if not exists account_post_likes_post_idx on public.account_post_likes(post_id);

create table if not exists public.account_post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.account_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  comment_text text not null check (char_length(comment_text) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists account_post_comments_post_idx on public.account_post_comments(post_id, created_at);

alter table public.account_posts enable row level security;
alter table public.account_post_likes enable row level security;
alter table public.account_post_comments enable row level security;

drop policy if exists "Public can view published account posts" on public.account_posts;
create policy "Public can view published account posts" on public.account_posts
for select to anon, authenticated using (is_published or owner_id = auth.uid());
drop policy if exists "Accounts can publish their own posts" on public.account_posts;
create policy "Accounts can publish their own posts" on public.account_posts
for insert to authenticated with check (
  owner_id = auth.uid()
  and exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.role in ('fan','artist'))
);
drop policy if exists "Accounts can update their own posts" on public.account_posts;
create policy "Accounts can update their own posts" on public.account_posts
for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists "Accounts can delete their own posts" on public.account_posts;
create policy "Accounts can delete their own posts" on public.account_posts
for delete to authenticated using (owner_id = auth.uid());

drop policy if exists "Public can view post likes" on public.account_post_likes;
create policy "Public can view post likes" on public.account_post_likes
for select to anon, authenticated using (true);
drop policy if exists "Accounts can like posts as themselves" on public.account_post_likes;
create policy "Accounts can like posts as themselves" on public.account_post_likes
for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "Accounts can remove their own likes" on public.account_post_likes;
create policy "Accounts can remove their own likes" on public.account_post_likes
for delete to authenticated using (user_id = auth.uid());

drop policy if exists "Public can view post comments" on public.account_post_comments;
create policy "Public can view post comments" on public.account_post_comments
for select to anon, authenticated using (true);
drop policy if exists "Accounts can comment as themselves" on public.account_post_comments;
create policy "Accounts can comment as themselves" on public.account_post_comments
for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "Accounts can delete their own comments" on public.account_post_comments;
create policy "Accounts can delete their own comments" on public.account_post_comments
for delete to authenticated using (user_id = auth.uid());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('account-posts','account-posts',true,104857600,
  array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set public = true, file_size_limit = 104857600,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can view account post media" on storage.objects;
create policy "Public can view account post media" on storage.objects
for select to public using (bucket_id = 'account-posts');
drop policy if exists "Accounts can upload their post media" on storage.objects;
create policy "Accounts can upload their post media" on storage.objects
for insert to authenticated with check (
  bucket_id = 'account-posts' and (storage.foldername(name))[1] = auth.uid()::text
);
drop policy if exists "Accounts can update their post media" on storage.objects;
create policy "Accounts can update their post media" on storage.objects
for update to authenticated using (
  bucket_id = 'account-posts' and (storage.foldername(name))[1] = auth.uid()::text
) with check (
  bucket_id = 'account-posts' and (storage.foldername(name))[1] = auth.uid()::text
);
drop policy if exists "Accounts can delete their post media" on storage.objects;
create policy "Accounts can delete their post media" on storage.objects
for delete to authenticated using (
  bucket_id = 'account-posts' and (storage.foldername(name))[1] = auth.uid()::text
);
