-- Likes on sightings.
create table if not exists public.sighting_likes (
  sighting_id uuid not null references public.sightings(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (sighting_id, user_id)
);

alter table public.sighting_likes enable row level security;

drop policy if exists "likes readable by members" on public.sighting_likes;
create policy "likes readable by members"
  on public.sighting_likes for select to authenticated using (true);

drop policy if exists "like as yourself" on public.sighting_likes;
create policy "like as yourself"
  on public.sighting_likes for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "unlike your own" on public.sighting_likes;
create policy "unlike your own"
  on public.sighting_likes for delete to authenticated
  using (user_id = auth.uid());

grant select, insert, delete on public.sighting_likes to authenticated;

alter publication supabase_realtime add table public.sighting_likes;

notify pgrst, 'reload schema';
