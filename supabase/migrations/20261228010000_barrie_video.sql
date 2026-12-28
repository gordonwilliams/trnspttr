-- "Train Spotting with Barrie" featured video (News tab, 2026-12-28).
-- Singleton row (id = 1). All members can read/watch; only
-- @barrie_campbel_tswb and admins can change the video. Enforcement is
-- in RLS, not just the UI hiding the editor.

create table if not exists public.barrie_video (
  id integer primary key check (id = 1),
  video_id text check (video_id is null or video_id ~ '^[A-Za-z0-9_-]{11}$'),
  url text,
  title text,
  author text,
  updated_by text,
  updated_at timestamptz
);

insert into public.barrie_video (id) values (1)
on conflict (id) do nothing;

-- Who may edit: Barrie (by username, exactly one 'l' in campbel) or admin.
create or replace function public.can_edit_barrie_video()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select p.is_admin or p.username = 'barrie_campbel_tswb'
    from public.profiles p where p.id = auth.uid()
  ), false);
$$;

revoke all on function public.can_edit_barrie_video() from public, anon;
grant execute on function public.can_edit_barrie_video() to authenticated;

alter table public.barrie_video enable row level security;

drop policy if exists "barrie video readable by members" on public.barrie_video;
create policy "barrie video readable by members"
  on public.barrie_video for select to authenticated using (true);

drop policy if exists "barrie video editable by barrie or admin" on public.barrie_video;
create policy "barrie video editable by barrie or admin"
  on public.barrie_video for update to authenticated
  using (public.can_edit_barrie_video())
  with check (public.can_edit_barrie_video());

drop policy if exists "barrie video insertable by barrie or admin" on public.barrie_video;
create policy "barrie video insertable by barrie or admin"
  on public.barrie_video for insert to authenticated
  with check (public.can_edit_barrie_video());

-- Explicit grants: RLS bypass does not replace table grants.
revoke all on public.barrie_video from anon;
revoke delete on public.barrie_video from authenticated;
grant select, insert, update on public.barrie_video to authenticated;
grant select, insert, update, delete on public.barrie_video to service_role;
