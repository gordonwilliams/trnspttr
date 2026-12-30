-- Opt-in phone (Web Push) notifications + opt-in @tagging in chat/comments.
-- Both default OFF. Tag notifications are created server-side by triggers so
-- a member can only be tagged if they opted in (allow_tags) and are approved.

alter table public.profiles
  add column if not exists allow_tags boolean not null default false;
alter table public.profiles
  add column if not exists phone_notifications boolean not null default false;
grant update (allow_tags, phone_notifications) on public.profiles to authenticated;

-- ---------------------------------------------------------- push subscriptions
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

drop policy if exists "own push subscriptions select" on public.push_subscriptions;
create policy "own push subscriptions select"
  on public.push_subscriptions for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "own push subscriptions insert" on public.push_subscriptions;
create policy "own push subscriptions insert"
  on public.push_subscriptions for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "own push subscriptions update" on public.push_subscriptions;
create policy "own push subscriptions update"
  on public.push_subscriptions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own push subscriptions delete" on public.push_subscriptions;
create policy "own push subscriptions delete"
  on public.push_subscriptions for delete to authenticated
  using (user_id = auth.uid());

revoke all on public.push_subscriptions from anon;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;

-- ------------------------------------------------------------- tag notifications
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications
  add constraint notifications_kind_check
  check (kind in ('message', 'like', 'freight', 'comment', 'comment_like', 'tag'));
alter table public.notifications
  add column if not exists channel text;

-- Shared tag fan-out: parse @usernames (max 5 distinct), notify only
-- opted-in approved members, never the author.
create or replace function public.notify_tags(
  p_author uuid, p_body text, p_sighting uuid, p_context text, p_channel text
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_excerpt text;
  v_tagged record;
begin
  select coalesce(nullif(display_name, ''), username) into v_name
    from public.profiles where id = p_author;
  v_excerpt := left(regexp_replace(p_body, '\s+', ' ', 'g'), 80);
  if length(p_body) > 80 then v_excerpt := v_excerpt || '…'; end if;
  for v_tagged in
    select p.id
      from (
        select distinct lower(m[1]) as uname
          from regexp_matches(p_body, '@([a-z0-9_]{3,24})', 'gi') as m
         limit 5
      ) tags
      join public.profiles p on p.username = tags.uname
     where p.allow_tags
       and p.approval_status = 'approved'
       and p.id <> p_author
  loop
    insert into public.notifications (user_id, actor_id, kind, sighting_id, channel, body)
    values (v_tagged.id, p_author, 'tag', p_sighting, p_channel,
            coalesce(v_name, 'A member') || ' tagged you ' || p_context ||
            ': "' || v_excerpt || '"');
  end loop;
end;
$$;
revoke all on function public.notify_tags(uuid, text, uuid, text, text) from public, anon, authenticated;

create or replace function public.notify_on_chat_tag()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  perform public.notify_tags(new.user_id, new.body, null,
    'in #' || new.channel || ' chat', new.channel);
  return new;
end;
$$;
drop trigger if exists on_chat_tag_notify on public.chat_messages;
create trigger on_chat_tag_notify
  after insert on public.chat_messages
  for each row execute function public.notify_on_chat_tag();

create or replace function public.notify_on_comment_tag()
returns trigger language plpgsql security definer set search_path = public
as $$
declare v_title text;
begin
  select title into v_title from public.sightings where id = new.sighting_id;
  perform public.notify_tags(new.user_id, new.body, new.sighting_id,
    'in a comment on "' || coalesce(v_title, 'a sighting') || '"', null);
  return new;
end;
$$;
drop trigger if exists on_comment_tag_notify on public.comments;
create trigger on_comment_tag_notify
  after insert on public.comments
  for each row execute function public.notify_on_comment_tag();

-- ------------------------------------------------- bell notification -> Web Push
-- Every bell notification also offers a phone push; /api/push-send checks
-- the member's phone_notifications opt-in and their subscriptions.
create extension if not exists pg_net;

create or replace function public.push_on_notification()
returns trigger language plpgsql security definer set search_path = public
as $$
declare v_secret text;
begin
  select decrypted_secret into v_secret
    from vault.decrypted_secrets
   where name = 'member_webhook_secret'
   limit 1;
  if v_secret is null then return new; end if;
  perform net.http_post(
    url := 'https://trnspttr.pages.dev/api/push-send',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-webhook-secret', v_secret
    ),
    body := jsonb_build_object('notificationId', new.id)
  );
  return new;
end;
$$;
drop trigger if exists on_notification_push on public.notifications;
create trigger on_notification_push
  after insert on public.notifications
  for each row execute function public.push_on_notification();

notify pgrst, 'reload schema';
