-- In-app notifications for direct messages and likes.
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  kind text not null check (kind in ('message', 'like')),
  sighting_id uuid references public.sightings(id) on delete cascade,
  body text not null,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx
  on public.notifications (user_id, created_at desc);

alter table public.notifications enable row level security;

drop policy if exists "own notifications" on public.notifications;
create policy "own notifications"
  on public.notifications for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "mark own notifications read" on public.notifications;
create policy "mark own notifications read"
  on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "delete own notifications" on public.notifications;
create policy "delete own notifications"
  on public.notifications for delete to authenticated
  using (user_id = auth.uid());

grant select, delete on public.notifications to authenticated;
grant update (is_read) on public.notifications to authenticated;

-- New direct message -> notify recipient
create or replace function public.notify_on_dm()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_name text;
begin
  select coalesce(nullif(display_name, ''), username) into v_name
    from public.profiles where id = new.sender_id;
  insert into public.notifications (user_id, actor_id, kind, body)
  values (new.recipient_id, new.sender_id, 'message',
          coalesce(v_name, 'A member') || ' sent you a message');
  return new;
end;
$$;
drop trigger if exists on_dm_notify on public.direct_messages;
create trigger on_dm_notify
  after insert on public.direct_messages
  for each row execute function public.notify_on_dm();

-- Like on my sighting -> notify sighting owner (not for self-likes)
create or replace function public.notify_on_like()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_title text;
  v_name text;
begin
  select user_id, title into v_owner, v_title
    from public.sightings where id = new.sighting_id;
  if v_owner is null or v_owner = new.user_id then
    return new;
  end if;
  select coalesce(nullif(display_name, ''), username) into v_name
    from public.profiles where id = new.user_id;
  insert into public.notifications (user_id, actor_id, kind, sighting_id, body)
  values (v_owner, new.user_id, 'like', new.sighting_id,
          coalesce(v_name, 'A member') || ' liked your sighting "' || v_title || '"');
  return new;
end;
$$;
drop trigger if exists on_like_notify on public.sighting_likes;
create trigger on_like_notify
  after insert on public.sighting_likes
  for each row execute function public.notify_on_like();

alter publication supabase_realtime add table public.notifications;

notify pgrst, 'reload schema';
