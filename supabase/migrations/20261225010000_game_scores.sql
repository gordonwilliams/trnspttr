-- Coupling Up game scores: one row per member per game, keeping their
-- highest score. Members can read the leaderboard; the only way to write
-- is the submit_game_score RPC, which takes the member from auth.uid()
-- so nobody can post a score as someone else.

create table if not exists public.game_scores (
  user_id uuid not null references public.profiles(id) on delete cascade,
  game text not null default 'coupling-up',
  best_score integer not null check (best_score between 0 and 250),
  best_rank text,
  last_score integer check (last_score between 0 and 250),
  games_played integer not null default 0 check (games_played >= 0),
  best_achieved_at timestamptz,
  last_played_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, game)
);

alter table public.game_scores enable row level security;

drop policy if exists "game scores readable by members" on public.game_scores;
create policy "game scores readable by members"
  on public.game_scores for select to authenticated using (true);

-- No direct writes for members (or anon): scores only land via the RPC.
revoke all on public.game_scores from anon;
revoke insert, update, delete on public.game_scores from authenticated;
grant select on public.game_scores to authenticated;
-- service_role also needs table grants (RLS bypass does not replace them).
grant select, insert, update, delete on public.game_scores to service_role;

create or replace function public.submit_game_score(
  p_game text,
  p_score integer,
  p_rank text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_prev_best integer;
  v_prev_overall integer;
  v_row public.game_scores%rowtype;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_score is null or p_score < 0 or p_score > 250 then
    raise exception 'score out of range';
  end if;
  if p_game is null or length(trim(p_game)) = 0 or length(p_game) > 64 then
    raise exception 'invalid game';
  end if;
  if not exists (select 1 from public.profiles where id = v_user) then
    raise exception 'profile not found';
  end if;

  select best_score into v_prev_best
    from public.game_scores where user_id = v_user and game = p_game;
  select max(best_score) into v_prev_overall
    from public.game_scores where game = p_game;

  insert into public.game_scores (
    user_id, game, best_score, best_rank, last_score, games_played,
    best_achieved_at, last_played_at
  ) values (
    v_user, p_game, p_score, left(nullif(trim(p_rank), ''), 80), p_score, 1,
    now(), now()
  )
  on conflict (user_id, game) do update set
    games_played = public.game_scores.games_played + 1,
    last_score = excluded.last_score,
    last_played_at = now(),
    updated_at = now(),
    best_score = greatest(public.game_scores.best_score, excluded.best_score),
    best_rank = case
      when excluded.best_score > public.game_scores.best_score
        then excluded.best_rank
      else public.game_scores.best_rank
    end,
    best_achieved_at = case
      when excluded.best_score > public.game_scores.best_score
        then now()
      else public.game_scores.best_achieved_at
    end
  returning * into v_row;

  return jsonb_build_object(
    'score', p_score,
    'best_score', v_row.best_score,
    'best_rank', v_row.best_rank,
    'games_played', v_row.games_played,
    'previous_best', v_prev_best,
    'is_personal_best', v_prev_best is null or p_score > v_prev_best,
    'is_new_overall_best', v_prev_overall is null or p_score > v_prev_overall,
    'is_tied_overall_best',
      v_prev_overall is not null and p_score = v_prev_overall
        and (v_prev_best is null or v_prev_best < p_score),
    'overall_best', greatest(coalesce(v_prev_overall, 0), p_score)
  );
end;
$$;

revoke all on function public.submit_game_score(text, integer, text) from public, anon;
grant execute on function public.submit_game_score(text, integer, text)
  to authenticated, service_role;

notify pgrst, 'reload schema';
