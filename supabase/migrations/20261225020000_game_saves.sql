-- Coupling Up autosave: one saved evening per member per game, so a member
-- can stop playing and resume later (including on another device).
-- A save is private: only its owner can read or write it.

create table if not exists public.game_saves (
  user_id uuid not null references public.profiles(id) on delete cascade,
  game text not null default 'coupling-up',
  state jsonb not null check (octet_length(state::text) <= 65536),
  score integer check (score between 0 and 250),
  scene text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, game)
);

alter table public.game_saves enable row level security;

drop policy if exists "own game save readable" on public.game_saves;
create policy "own game save readable"
  on public.game_saves for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "own game save insertable" on public.game_saves;
create policy "own game save insertable"
  on public.game_saves for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "own game save updatable" on public.game_saves;
create policy "own game save updatable"
  on public.game_saves for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "own game save deletable" on public.game_saves;
create policy "own game save deletable"
  on public.game_saves for delete to authenticated
  using (user_id = auth.uid());

revoke all on public.game_saves from anon;
grant select, insert, update, delete on public.game_saves to authenticated;
-- service_role also needs table grants (RLS bypass does not replace them).
grant select, insert, update, delete on public.game_saves to service_role;

notify pgrst, 'reload schema';
