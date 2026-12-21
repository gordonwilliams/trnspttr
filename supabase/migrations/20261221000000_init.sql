-- TRNSPTTR (Train Spotter) — initial schema
-- Run this whole file once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
-- It creates the tables, Row Level Security policies, the private photo
-- bucket, the invite-code sign-up gate, and realtime chat.
--
-- Security model:
--   * The browser only ever uses the anon/publishable key.
--   * Every table has RLS enabled. Logged-in (invited) members can read
--     sightings/comments/chat; they can only write their own rows.
--   * Admins (profiles.is_admin = true) can delete any content and
--     manage invite codes and reports.
--   * Sign-ups require a valid invite code. This is enforced in the
--     database by a trigger on auth.users, so it cannot be bypassed by
--     calling the API directly with the anon key.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique
    check (username ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null default '' check (char_length(display_name) <= 60),
  avatar_url text,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------ invite codes
create table if not exists public.invite_codes (
  code text primary key check (char_length(code) between 6 and 64),
  created_by uuid references public.profiles (id) on delete set null,
  note text,
  max_uses integer not null default 1 check (max_uses > 0),
  uses integer not null default 0 check (uses >= 0),
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

-- --------------------------------------------------------------- sightings
create table if not exists public.sightings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  loco text not null default '' check (char_length(loco) <= 80),
  location_name text not null default '' check (char_length(location_name) <= 120),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  is_approximate boolean not null default false,
  spotted_at timestamptz not null default now(),
  photo_path text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sightings_created_at_idx on public.sightings (created_at desc);
create index if not exists sightings_user_id_idx on public.sightings (user_id);

-- ---------------------------------------------------------------- comments
create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  sighting_id uuid not null references public.sightings (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists comments_sighting_id_idx on public.comments (sighting_id, created_at);

-- ------------------------------------------------------------- chat messages
create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_created_at_idx on public.chat_messages (created_at desc);

-- ------------------------------------------------------------------ reports
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  content_type text not null check (content_type in ('sighting', 'comment', 'chat_message')),
  content_id uuid not null,
  reason text not null check (char_length(reason) between 1 and 500),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now()
);
create index if not exists reports_status_idx on public.reports (status, created_at desc);

-- ------------------------------------------------------------------ helpers
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select p.is_admin from public.profiles p where p.id = auth.uid()), false);
$$;

-- Friendly pre-check for the sign-up form. Returns only true/false, never
-- any code details. The trigger below is the real enforcement.
create or replace function public.validate_invite_code(p_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.invite_codes c
    where c.code = upper(trim(p_code))
      and c.uses < c.max_uses
      and (c.expires_at is null or c.expires_at > now())
  );
$$;

-- ------------------------------------------------- sign-up gate + profile
-- Runs when Supabase Auth creates a user. Requires invite_code, username
-- and display_name in the sign-up metadata; consumes one invite use and
-- creates the profile atomically. An invalid/expired/exhausted code (or a
-- taken username) aborts the sign-up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := upper(trim(coalesce(new.raw_user_meta_data ->> 'invite_code', '')));
  v_username text := lower(trim(coalesce(new.raw_user_meta_data ->> 'username', '')));
  v_display text := trim(coalesce(new.raw_user_meta_data ->> 'display_name', ''));
  v_rows integer;
begin
  if v_code = '' then
    raise exception 'An invite code is required to join TRNSPTTR.';
  end if;
  if v_username !~ '^[a-z0-9_]{3,24}$' then
    raise exception 'Username must be 3-24 characters: lowercase letters, numbers or underscores.';
  end if;

  update public.invite_codes
     set uses = uses + 1
   where code = v_code
     and uses < max_uses
     and (expires_at is null or expires_at > now());
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'That invite code is not valid, has expired, or has already been used.';
  end if;

  insert into public.profiles (id, username, display_name)
  values (new.id, v_username, left(v_display, 60));
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep sightings.updated_at fresh.
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
drop trigger if exists sightings_touch_updated_at on public.sightings;
create trigger sightings_touch_updated_at
  before update on public.sightings
  for each row execute function public.touch_updated_at();

-- ------------------------------------------------------------- enable RLS
alter table public.profiles enable row level security;
alter table public.invite_codes enable row level security;
alter table public.sightings enable row level security;
alter table public.comments enable row level security;
alter table public.chat_messages enable row level security;
alter table public.reports enable row level security;

-- Grants: RLS policies below decide which rows; grants decide which
-- operations are even attempted. Note profiles: members may only update
-- display_name/avatar_url, never is_admin or username.
grant select on public.profiles to authenticated;
grant update (display_name, avatar_url) on public.profiles to authenticated;
grant insert on public.profiles to authenticated; -- fallback profile creation, policy-restricted
grant select, insert, update, delete on public.sightings to authenticated;
grant select, insert, delete on public.comments to authenticated;
grant select, insert, delete on public.chat_messages to authenticated;
grant select, insert, update on public.reports to authenticated;
grant select, insert, update, delete on public.invite_codes to authenticated; -- admin-only via policy
grant execute on function public.validate_invite_code(text) to anon, authenticated;
grant execute on function public.is_admin() to authenticated;

-- --------------------------------------------------------------- policies
-- profiles: members can see each other; update only your own row.
drop policy if exists "profiles are readable by members" on public.profiles;
create policy "profiles are readable by members"
  on public.profiles for select to authenticated using (true);

drop policy if exists "create own profile" on public.profiles;
create policy "create own profile"
  on public.profiles for insert to authenticated
  with check (id = auth.uid() and is_admin = false);

drop policy if exists "update own profile" on public.profiles;
create policy "update own profile"
  on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- invite codes: admins only. (Validation goes through the RPC above.)
drop policy if exists "admins manage invite codes" on public.invite_codes;
create policy "admins manage invite codes"
  on public.invite_codes for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- sightings: members read all; write only your own; admin can do anything.
drop policy if exists "members read sightings" on public.sightings;
create policy "members read sightings"
  on public.sightings for select to authenticated using (true);

drop policy if exists "members create own sightings" on public.sightings;
create policy "members create own sightings"
  on public.sightings for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "update own sightings or admin" on public.sightings;
create policy "update own sightings or admin"
  on public.sightings for update to authenticated
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

drop policy if exists "delete own sightings or admin" on public.sightings;
create policy "delete own sightings or admin"
  on public.sightings for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- comments
drop policy if exists "members read comments" on public.comments;
create policy "members read comments"
  on public.comments for select to authenticated using (true);

drop policy if exists "members create own comments" on public.comments;
create policy "members create own comments"
  on public.comments for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "delete own comments or admin" on public.comments;
create policy "delete own comments or admin"
  on public.comments for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- chat
drop policy if exists "members read chat" on public.chat_messages;
create policy "members read chat"
  on public.chat_messages for select to authenticated using (true);

drop policy if exists "members send own chat" on public.chat_messages;
create policy "members send own chat"
  on public.chat_messages for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "delete own chat or admin" on public.chat_messages;
create policy "delete own chat or admin"
  on public.chat_messages for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- reports: members file and see their own; admins see and resolve all.
drop policy if exists "file own reports" on public.reports;
create policy "file own reports"
  on public.reports for insert to authenticated
  with check (reporter_id = auth.uid());

drop policy if exists "read own reports or admin" on public.reports;
create policy "read own reports or admin"
  on public.reports for select to authenticated
  using (reporter_id = auth.uid() or public.is_admin());

drop policy if exists "admins update reports" on public.reports;
create policy "admins update reports"
  on public.reports for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- --------------------------------------------------------- storage bucket
-- Private bucket: photos are served via short-lived signed URLs to
-- logged-in members only. Files live under <user-id>/<file>.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sighting-photos', 'sighting-photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "members read sighting photos" on storage.objects;
create policy "members read sighting photos"
  on storage.objects for select to authenticated
  using (bucket_id = 'sighting-photos');

drop policy if exists "members upload own sighting photos" on storage.objects;
create policy "members upload own sighting photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'sighting-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "update own sighting photos or admin" on storage.objects;
create policy "update own sighting photos or admin"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'sighting-photos'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );

drop policy if exists "delete own sighting photos or admin" on storage.objects;
create policy "delete own sighting photos or admin"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'sighting-photos'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );

-- ---------------------------------------------------------------- realtime
do $$
begin
  alter publication supabase_realtime add table public.chat_messages;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.comments;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.sightings;
exception when duplicate_object then null;
end $$;

-- ------------------------------------------------------------- bootstrap
-- BEFORE the first sign-up, create your first invite code by running
-- (change the code to something only you know, then sign up through the
-- app with it):
--
--   insert into public.invite_codes (code, note, max_uses)
--   values ('CHANGE-ME-FIRST-CODE', 'Gordon bootstrap', 1);
--
-- After signing up, make yourself admin (use your username):
--
--   update public.profiles set is_admin = true where username = 'your_username';
--
-- From then on you can create invite codes inside the app
-- (Profile tab -> Admin), or here in SQL, e.g.:
--
--   insert into public.invite_codes (code, note, max_uses, expires_at)
--   values ('FRIENDS-2026', 'First friends batch', 10, now() + interval '90 days');
