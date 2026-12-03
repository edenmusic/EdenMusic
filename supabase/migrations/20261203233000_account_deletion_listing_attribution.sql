alter table public.song add column if not exists publisher_display_name text, add column if not exists publisher_deleted_at timestamptz;
alter table public.fun_vault_videos add column if not exists publisher_display_name text, add column if not exists publisher_deleted_at timestamptz;
alter table public.merchandise add column if not exists publisher_display_name text, add column if not exists publisher_deleted_at timestamptz;
alter table public.upcoming_events add column if not exists publisher_display_name text, add column if not exists publisher_deleted_at timestamptz;
alter table public.live_events add column if not exists publisher_display_name text, add column if not exists publisher_deleted_at timestamptz;
alter table public.linked_account_content add column if not exists publisher_display_name text, add column if not exists publisher_deleted_at timestamptz;
