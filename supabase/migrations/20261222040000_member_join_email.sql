-- Email admins when a new member joins.
-- A trigger on profiles calls the site's /api/notify-member function via
-- pg_net, authenticated with a shared secret stored in Supabase Vault
-- (named 'member_webhook_secret') and mirrored as the Cloudflare
-- environment variable MEMBER_WEBHOOK_SECRET.

alter table public.profiles
  add column if not exists admin_notified_at timestamptz;

create extension if not exists pg_net;

create or replace function public.notify_admin_new_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret text;
begin
  select decrypted_secret into v_secret
    from vault.decrypted_secrets
   where name = 'member_webhook_secret'
   limit 1;
  if v_secret is null then
    return new;
  end if;
  perform net.http_post(
    url := 'https://trnspttr.pages.dev/api/notify-member',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-webhook-secret', v_secret
    ),
    body := jsonb_build_object('profileId', new.id)
  );
  return new;
end;
$$;

drop trigger if exists on_profile_created_notify_admin on public.profiles;
create trigger on_profile_created_notify_admin
  after insert on public.profiles
  for each row execute function public.notify_admin_new_member();

notify pgrst, 'reload schema';
