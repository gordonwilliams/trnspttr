-- Email notification functions call PostgREST as service_role.
-- RLS is bypassed for that role, but table grants are still required;
-- without these, profile/sighting lookups return 403 permission denied.
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public
  grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public
  grant usage, select on sequences to service_role;
