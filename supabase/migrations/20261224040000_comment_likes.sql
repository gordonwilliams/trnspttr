-- Likes on comments, with an in-app notification to the comment author.
create table if not exists public.comment_likes (
  comment_id uuid not null references public.comments(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);

alter table public.comment_likes enable row level security;

drop policy if exists "comment likes readable by members" on public.comment_likes;
create policy "comment likes readable by members"
  on public.comment_likes for select to authenticated using (true);

drop policy if exists "like comment as yourself" on public.comment_likes;
create policy "like comment as yourself"
  on public.comment_likes for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "unlike comment your own" on public.comment_likes;
create policy "unlike comment your own"
  on public.comment_likes for delete to authenticated
  using (user_id = auth.uid());

grant select, insert, delete on public.comment_likes to authenticated;
-- service_role also needs table grants (RLS bypass does not replace them).
grant select, insert, update, delete on public.comment_likes to service_role;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications
  add constraint notifications_kind_check
  check (kind in ('message', 'like', 'freight', 'comment', 'comment_like'));

create or replace function public.notify_on_comment_like()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_author uuid;
  v_sighting uuid;
  v_title text;
  v_name text;
  v_excerpt text;
begin
  select c.user_id, c.sighting_id, s.title,
         left(regexp_replace(c.body, '\s+', ' ', 'g'), 80)
    into v_author, v_sighting, v_title, v_excerpt
    from public.comments c
    join public.sightings s on s.id = c.sighting_id
    where c.id = new.comment_id;
  if v_author is null or v_author = new.user_id then
    return new;
  end if;
  select coalesce(nullif(display_name, ''), username) into v_name
    from public.profiles where id = new.user_id;
  insert into public.notifications (user_id, actor_id, kind, sighting_id, body)
  values (v_author, new.user_id, 'comment_like', v_sighting,
          coalesce(v_name, 'A member') || ' liked your comment on "' || v_title || '": "' || v_excerpt || '"');
  return new;
end;
$$;
drop trigger if exists on_comment_like_notify on public.comment_likes;
create trigger on_comment_like_notify
  after insert on public.comment_likes
  for each row execute function public.notify_on_comment_like();

notify pgrst, 'reload schema';
