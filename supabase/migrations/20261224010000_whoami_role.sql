-- Diagnostic: report which Postgres role a REST request runs as.
create or replace function public.whoami_role()
returns jsonb
language sql
stable
security invoker
as $$
  select jsonb_build_object(
    'current_user', current_user,
    'auth_role', auth.role(),
    'auth_uid', auth.uid()
  )
$$;
grant execute on function public.whoami_role() to anon, authenticated, service_role;
