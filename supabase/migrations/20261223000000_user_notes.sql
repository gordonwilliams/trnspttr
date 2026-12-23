-- Private per-user notes (Notes tab). Only the owner can read/write.
create table if not exists public.user_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null default '' check (char_length(title) <= 200),
  body text not null default '' check (char_length(body) <= 20000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists user_notes_user_updated_idx
  on public.user_notes (user_id, updated_at desc);
alter table public.user_notes enable row level security;
grant select, insert, update, delete on public.user_notes to authenticated;
drop policy if exists "own notes select" on public.user_notes;
create policy "own notes select" on public.user_notes
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "own notes insert" on public.user_notes;
create policy "own notes insert" on public.user_notes
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "own notes update" on public.user_notes;
create policy "own notes update" on public.user_notes
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own notes delete" on public.user_notes;
create policy "own notes delete" on public.user_notes
  for delete to authenticated using (user_id = auth.uid());
notify pgrst, 'reload schema';
