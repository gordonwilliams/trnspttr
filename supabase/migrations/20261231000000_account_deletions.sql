-- Anonymised account-deletion log for admin stats. No username, email or
-- user id is retained: the departing member's data is gone, only counts
-- and any exit-survey answers they chose to give remain.

create table if not exists public.account_deletions (
  id uuid primary key default gen_random_uuid(),
  deleted_at timestamptz not null default now(),
  source text not null check (source in ('self', 'admin')),
  reason text,
  feedback text,
  member_since timestamptz,
  sightings_count integer
);

alter table public.account_deletions enable row level security;

drop policy if exists "admins read account deletions" on public.account_deletions;
create policy "admins read account deletions"
  on public.account_deletions for select to authenticated
  using (public.is_admin());

grant select on public.account_deletions to authenticated;
grant insert, select on public.account_deletions to service_role;
