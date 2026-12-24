-- Per-member read state for sighting comments, so cards can show
-- whether the latest comment is unread.
create table if not exists public.comment_reads (
  user_id uuid not null references public.profiles(id) on delete cascade,
  sighting_id uuid not null references public.sightings(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (user_id, sighting_id)
);

alter table public.comment_reads enable row level security;

drop policy if exists "own comment reads" on public.comment_reads;
create policy "own comment reads"
  on public.comment_reads for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update, delete on public.comment_reads to authenticated;

-- Seed existing members/sightings as read, so only comments from now
-- on glow as unread.
insert into public.comment_reads (user_id, sighting_id, last_read_at)
select p.id, s.id, now() from public.profiles p cross join public.sightings s
on conflict (user_id, sighting_id) do nothing;

notify pgrst, 'reload schema';
