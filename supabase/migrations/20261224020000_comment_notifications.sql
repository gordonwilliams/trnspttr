-- Comment on my sighting -> notify sighting owner (not for self-comments).
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications
  add constraint notifications_kind_check
  check (kind in ('message', 'like', 'freight', 'comment'));

create or replace function public.notify_on_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_title text;
  v_name text;
  v_excerpt text;
begin
  select user_id, title into v_owner, v_title
    from public.sightings where id = new.sighting_id;
  if v_owner is null or v_owner = new.user_id then
    return new;
  end if;
  select coalesce(nullif(display_name, ''), username) into v_name
    from public.profiles where id = new.user_id;
  v_excerpt := left(regexp_replace(new.body, '\s+', ' ', 'g'), 80);
  if length(new.body) > 80 then
    v_excerpt := v_excerpt || '…';
  end if;
  insert into public.notifications (user_id, actor_id, kind, sighting_id, body)
  values (v_owner, new.user_id, 'comment', new.sighting_id,
          coalesce(v_name, 'A member') || ' commented on your sighting "' || v_title || '": "' || v_excerpt || '"');
  return new;
end;
$$;
drop trigger if exists on_comment_notify on public.comments;
create trigger on_comment_notify
  after insert on public.comments
  for each row execute function public.notify_on_comment();

notify pgrst, 'reload schema';
