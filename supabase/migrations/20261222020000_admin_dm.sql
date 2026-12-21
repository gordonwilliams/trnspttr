-- Admins may direct-message any member (e.g. for moderation or a welcome),
-- even if that member has not enabled direct messages.

create or replace function public.can_receive_dm(recipient uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select recipient <> auth.uid()
    and (
      public.is_admin()
      or coalesce((select p.dm_enabled from public.profiles p where p.id = recipient), false)
      or exists (
        select 1 from public.direct_messages d
        where d.sender_id = recipient and d.recipient_id = auth.uid()
      )
    );
$$;

notify pgrst, 'reload schema';
