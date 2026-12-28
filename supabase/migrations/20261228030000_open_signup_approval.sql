-- Open sign-up with approval queue (2026-12-28, Gordon's choice).
-- Invite code becomes OPTIONAL: a valid code still approves immediately
-- (and is consumed); no code creates a 'pending' profile that can look
-- around but cannot post until an admin approves. An invalid code still
-- aborts sign-up so typos are caught. Existing members are 'approved'.
-- Column default is 'pending' so no insert path can self-approve.

-- Added with default 'approved' so existing invite-era members backfill
-- approved; the default is flipped to 'pending' right after, so no new
-- insert path can self-approve. Safe to re-run.
alter table public.profiles
  add column if not exists approval_status text not null default 'approved'
    check (approval_status in ('approved', 'pending', 'rejected')),
  add column if not exists home_state text
    check (home_state is null or home_state in
      ('VIC', 'NSW', 'QLD', 'SA', 'WA', 'TAS', 'ACT', 'NT', 'Outside Australia')),
  add column if not exists home_city text
    check (home_city is null or char_length(home_city) <= 80),
  add column if not exists heard_about text
    check (heard_about is null or heard_about in
      ('Facebook', 'YouTube', 'Friend', 'Other')),
  add column if not exists spot_interests text
    check (spot_interests is null or char_length(spot_interests) <= 200),
  add column if not exists about text
    check (about is null or char_length(about) <= 500),
  add column if not exists rules_agreed_at timestamptz,
  add column if not exists welcome_sent_at timestamptz;

alter table public.profiles
  alter column approval_status set default 'pending';

-- Members must never edit their own approval or application answers.
revoke update (approval_status, home_state, home_city, heard_about,
               spot_interests, about, rules_agreed_at, welcome_sent_at)
  on public.profiles from authenticated;

-- ------------------------------------------------------------- helpers
create or replace function public.is_approved()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.is_admin or p.approval_status = 'approved'
       from public.profiles p where p.id = auth.uid()),
    false);
$$;
grant execute on function public.is_approved() to authenticated;

-- The sign-up form probes this: before this migration runs the RPC does
-- not exist and the form keeps requiring an invite code, so deploying the
-- app first cannot break invite sign-ups.
create or replace function public.open_signup_enabled()
returns boolean
language sql
stable
as $$ select true; $$;
grant execute on function public.open_signup_enabled() to anon, authenticated;

-- ------------------------------------------------- sign-up + application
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
  v_state text := trim(coalesce(new.raw_user_meta_data ->> 'home_state', ''));
  v_heard text := trim(coalesce(new.raw_user_meta_data ->> 'heard_about', ''));
  v_honeypot text := trim(coalesce(new.raw_user_meta_data ->> 'company_website', ''));
  v_status text := 'pending';
  v_rows integer;
begin
  if v_username !~ '^[a-z0-9_]{3,24}$' then
    raise exception 'Username must be 3-24 characters: lowercase letters, numbers or underscores.';
  end if;

  if v_code <> '' then
    update public.invite_codes
       set uses = uses + 1
     where code = v_code
       and uses < max_uses
       and (expires_at is null or expires_at > now());
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception 'That invite code is not valid, has expired, or has already been used.';
    end if;
    v_status := 'approved';
  end if;

  -- Honeypot filled = bot. Account is created but lands rejected, so the
  -- bot sees a normal sign-up and gets nowhere.
  if v_honeypot <> '' then
    v_status := 'rejected';
  end if;

  insert into public.profiles (
    id, username, display_name, approval_status,
    home_state, home_city, heard_about, spot_interests, about, rules_agreed_at
  ) values (
    new.id,
    v_username,
    left(v_display, 60),
    v_status,
    case when v_state in ('VIC','NSW','QLD','SA','WA','TAS','ACT','NT','Outside Australia')
         then v_state else null end,
    nullif(left(trim(coalesce(new.raw_user_meta_data ->> 'home_city', '')), 80), ''),
    case when v_heard in ('Facebook','YouTube','Friend','Other')
         then v_heard else null end,
    nullif(left(trim(coalesce(new.raw_user_meta_data ->> 'spot_interests', '')), 200), ''),
    nullif(left(trim(coalesce(new.raw_user_meta_data ->> 'about', '')), 500), ''),
    case when (new.raw_user_meta_data ->> 'rules_agreed') = 'true'
         then now() else null end
  );
  return new;
end;
$$;

-- Fallback profile creation can never self-approve or self-promote.
drop policy if exists "create own profile" on public.profiles;
create policy "create own profile"
  on public.profiles for insert to authenticated
  with check (
    id = auth.uid() and is_admin = false
    and account_type = 'member' and approval_status = 'pending'
  );

-- ------------------------------------------- pending members cannot post
-- Reads stay open (look around); public writes need approval. Deletes of
-- own rows and private notes are untouched.
drop policy if exists "members create own sightings" on public.sightings;
create policy "members create own sightings"
  on public.sightings for insert to authenticated
  with check (user_id = auth.uid() and public.is_approved());

drop policy if exists "update own sightings or admin" on public.sightings;
create policy "update own sightings or admin"
  on public.sightings for update to authenticated
  using ((user_id = auth.uid() and public.is_approved()) or public.is_admin())
  with check ((user_id = auth.uid() and public.is_approved()) or public.is_admin());

drop policy if exists "members create own comments" on public.comments;
create policy "members create own comments"
  on public.comments for insert to authenticated
  with check (user_id = auth.uid() and public.is_approved());

drop policy if exists "members send own chat" on public.chat_messages;
create policy "members send own chat"
  on public.chat_messages for insert to authenticated
  with check (
    user_id = auth.uid()
    and public.is_approved()
    and (channel <> 'announcements' or public.is_admin())
  );

drop policy if exists "send direct messages to opted-in members" on public.direct_messages;
create policy "send direct messages to opted-in members"
  on public.direct_messages for insert to authenticated
  with check (
    sender_id = auth.uid()
    and public.is_approved()
    and public.can_receive_dm(recipient_id)
  );

drop policy if exists "like as yourself" on public.sighting_likes;
create policy "like as yourself"
  on public.sighting_likes for insert to authenticated
  with check (user_id = auth.uid() and public.is_approved());

drop policy if exists "like comment as yourself" on public.comment_likes;
create policy "like comment as yourself"
  on public.comment_likes for insert to authenticated
  with check (user_id = auth.uid() and public.is_approved());

drop policy if exists "file own reports" on public.reports;
create policy "file own reports"
  on public.reports for insert to authenticated
  with check (reporter_id = auth.uid() and public.is_approved());

drop policy if exists "members upload own sighting photos" on storage.objects;
create policy "members upload own sighting photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'sighting-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_approved()
  );

-- Game scores only for approved members (RPC is security definer, so the
-- check lives inside it).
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
  if not public.is_approved() then
    raise exception 'Your account is awaiting approval — scores save once Gordon approves you.';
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

-- ------------------------------------------------------- admin decisions
create or replace function public.set_approval_status(p_user_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can approve members.';
  end if;
  if p_status not in ('approved', 'pending', 'rejected') then
    raise exception 'Unknown approval status: %', p_status;
  end if;
  if p_user_id = auth.uid() then
    raise exception 'You cannot change your own approval status.';
  end if;
  update public.profiles set approval_status = p_status where id = p_user_id;
  if not found then
    raise exception 'Member not found.';
  end if;
end;
$$;
revoke all on function public.set_approval_status(uuid, text) from public, anon;
grant execute on function public.set_approval_status(uuid, text) to authenticated;

-- On approval, ping /api/notify-member (event 'approved') so the welcome
-- DM + approval email go out. The existing insert trigger already emails
-- admins about every new profile; the function distinguishes pending
-- (approval needed, no welcome yet) from invite-approved joins.
create or replace function public.notify_member_approved()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret text;
begin
  if old.approval_status = 'approved' or new.approval_status <> 'approved' then
    return new;
  end if;
  select decrypted_secret into v_secret
    from vault.decrypted_secrets
   where name = 'member_webhook_secret'
   limit 1;
  if v_secret is null then
    return new;
  end if;
  perform net.http_post(
    url := 'https://trnspttr.pages.dev/api/notify-member',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-webhook-secret', v_secret
    ),
    body := jsonb_build_object('profileId', new.id, 'event', 'approved')
  );
  return new;
end;
$$;
drop trigger if exists on_profile_approved_notify on public.profiles;
create trigger on_profile_approved_notify
  after update of approval_status on public.profiles
  for each row execute function public.notify_member_approved();

notify pgrst, 'reload schema';
