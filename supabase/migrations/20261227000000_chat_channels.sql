-- Chat channels: General (existing messages), one per state/territory,
-- and topic channels. Announcements is admin-post only.

alter table public.chat_messages
  add column if not exists channel text not null default 'general';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'chat_messages_channel_check'
  ) then
    alter table public.chat_messages
      add constraint chat_messages_channel_check check (channel in (
        'general', 'announcements',
        'vic', 'nsw', 'qld', 'sa', 'wa', 'tas', 'act', 'nt',
        'heritage', 'freight', 'id-photo-help', 'trip-reports', 'buffet-car'
      ));
  end if;
end $$;

create index if not exists chat_messages_channel_created_idx
  on public.chat_messages (channel, created_at desc);

drop policy if exists "members send own chat" on public.chat_messages;
create policy "members send own chat"
  on public.chat_messages for insert to authenticated
  with check (
    user_id = auth.uid()
    and (channel <> 'announcements' or public.is_admin())
  );
