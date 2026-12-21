-- Direct messages, opt-in per profile.
-- A member can only be messaged if they have enabled direct messages,
-- or if they have already messaged the sender (so replies always work
-- in a conversation they started).

alter table public.profiles
  add column if not exists dm_enabled boolean not null default false;

grant update (dm_enabled) on public.profiles to authenticated;

create table if not exists public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  check (sender_id <> recipient_id)
);

create index if not exists direct_messages_pair_idx
  on public.direct_messages (sender_id, recipient_id, created_at);
create index if not exists direct_messages_recipient_idx
  on public.direct_messages (recipient_id, created_at desc);

create or replace function public.can_receive_dm(recipient uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select recipient <> auth.uid()
    and (
      coalesce((select p.dm_enabled from public.profiles p where p.id = recipient), false)
      or exists (
        select 1 from public.direct_messages d
        where d.sender_id = recipient and d.recipient_id = auth.uid()
      )
    );
$$;

grant execute on function public.can_receive_dm(uuid) to authenticated;

alter table public.direct_messages enable row level security;
grant select, insert, delete on public.direct_messages to authenticated;

drop policy if exists "read own direct messages" on public.direct_messages;
create policy "read own direct messages"
  on public.direct_messages for select to authenticated
  using (sender_id = auth.uid() or recipient_id = auth.uid());

drop policy if exists "send direct messages to opted-in members" on public.direct_messages;
create policy "send direct messages to opted-in members"
  on public.direct_messages for insert to authenticated
  with check (sender_id = auth.uid() and public.can_receive_dm(recipient_id));

drop policy if exists "delete own direct messages" on public.direct_messages;
create policy "delete own direct messages"
  on public.direct_messages for delete to authenticated
  using (sender_id = auth.uid());

do $$
begin
  alter publication supabase_realtime add table public.direct_messages;
exception when duplicate_object then null;
end $$;

notify pgrst, 'reload schema';
