-- Account types + badges (2026-12-28): admin / contributor / supporter / member.
-- is_admin remains the source of admin power; account_type='admin' iff is_admin.
-- Members cannot change account_type (no column grant); admins use the RPC.

alter table public.profiles
  add column if not exists account_type text not null default 'member'
  check (account_type in ('admin', 'contributor', 'supporter', 'member'));

update public.profiles set account_type = 'admin' where is_admin;
update public.profiles set account_type = 'contributor'
  where username = 'barrie_campbel_tswb' and not is_admin;
update public.profiles set account_type = 'member'
  where not is_admin and username <> 'barrie_campbel_tswb'
    and account_type = 'admin';

-- New profiles can never self-assign a type.
drop policy if exists "create own profile" on public.profiles;
create policy "create own profile"
  on public.profiles for insert to authenticated
  with check (id = auth.uid() and is_admin = false and account_type = 'member');

-- No direct updates: deliberately no grant update (account_type) to authenticated.
revoke update (account_type) on public.profiles from authenticated;

create or replace function public.set_account_type(p_user_id uuid, p_account_type text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target_admin boolean;
  v_admin_count integer;
begin
  if not public.is_admin() then
    raise exception 'Only admins can change account types.';
  end if;
  if p_account_type not in ('admin', 'contributor', 'supporter', 'member') then
    raise exception 'Unknown account type: %', p_account_type;
  end if;
  select is_admin into v_target_admin from public.profiles where id = p_user_id;
  if not found then
    raise exception 'Member not found.';
  end if;
  if p_user_id = auth.uid() and p_account_type <> 'admin' then
    raise exception 'You cannot demote yourself.';
  end if;
  if v_target_admin and p_account_type <> 'admin' then
    select count(*) into v_admin_count from public.profiles where is_admin;
    if v_admin_count <= 1 then
      raise exception 'Cannot demote the last admin.';
    end if;
  end if;
  update public.profiles
     set account_type = p_account_type,
         is_admin = (p_account_type = 'admin')
   where id = p_user_id;
end;
$$;

revoke all on function public.set_account_type(uuid, text) from public, anon;
grant execute on function public.set_account_type(uuid, text) to authenticated;
