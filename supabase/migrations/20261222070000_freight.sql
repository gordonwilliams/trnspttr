-- Freight category + freight alerts.
alter table public.sightings
  add column if not exists category text not null default 'passenger'
  check (category in ('passenger', 'freight', 'heritage', 'other'));

alter table public.profiles
  add column if not exists freight_alerts boolean not null default false;
grant update (freight_alerts) on public.profiles to authenticated;

-- Allow 'freight' notifications
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications
  add constraint notifications_kind_check
  check (kind in ('message', 'like', 'freight'));

create or replace function public.notify_on_freight()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_name text;
begin
  if new.category <> 'freight' then return new; end if;
  select coalesce(nullif(display_name, ''), username) into v_name
    from public.profiles where id = new.user_id;
  insert into public.notifications (user_id, actor_id, kind, sighting_id, body)
  select p.id, new.user_id, 'freight', new.id,
         '🚛 Freight alert: ' || coalesce(v_name, 'A member') ||
         ' spotted ' || new.title ||
         case when new.location_name is not null and new.location_name <> ''
              then ' at ' || new.location_name else '' end
    from public.profiles p
   where p.freight_alerts = true and p.id <> new.user_id;
  return new;
end;
$$;
drop trigger if exists on_freight_notify on public.sightings;
create trigger on_freight_notify
  after insert on public.sightings
  for each row execute function public.notify_on_freight();

notify pgrst, 'reload schema';
