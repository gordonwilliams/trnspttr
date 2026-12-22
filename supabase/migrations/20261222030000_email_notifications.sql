-- Opt-in email notifications for new sightings.
alter table public.profiles
  add column if not exists email_notifications boolean not null default false;

-- Set once the notification email for a sighting has been sent,
-- so members are never emailed twice about the same sighting.
alter table public.sightings
  add column if not exists notified_at timestamptz;

notify pgrst, 'reload schema';

-- Members may toggle their own opt-in (row access still governed by RLS).
grant update (email_notifications) on public.profiles to authenticated;
