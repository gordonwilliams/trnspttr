-- Storage usage meter: aggregate bytes/counts for the sighting-photos
-- bucket (hard-scoped; no other bucket is ever read), split into photos
-- (image/*), videos (video/*) and everything else. Aggregates only --
-- never object names or paths.
--
-- Two entry points over one private aggregate helper, so no caller check
-- depends on JWT role claims:
--   * public.storage_usage()         -- signed-in admins only
--     (execute granted to authenticated; the function refuses non-admins)
--   * public.storage_usage_service() -- the /api/storage-usage daily
--     check only (execute granted to service_role alone)
-- The helper itself is executable by nobody but its owner.
--
-- The 1 GB limit is the Supabase free-tier storage allowance; it is
-- reported here so the admin meter and the API endpoint agree on it.
--
-- Safe to re-run: create or replace + grants re-applied every run.

create or replace function public.storage_usage_aggregate()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with objects as (
    select
      -- metadata->>'size' is a string of bytes; regex-guard the cast so
      -- anything missing/non-numeric counts as 0 bytes (and is tallied in
      -- unknownSizeCount) rather than failing the whole meter.
      case
        when o.metadata ->> 'size' ~ '^[0-9]+(\.[0-9]+)?$'
          then (o.metadata ->> 'size')::numeric
        else 0
      end as bytes,
      (o.metadata ->> 'size' is null
        or o.metadata ->> 'size' !~ '^[0-9]+(\.[0-9]+)?$') as size_unknown,
      coalesce(o.metadata ->> 'mimetype', '') as mimetype
    from storage.objects o
    where o.bucket_id = 'sighting-photos'
  ),
  totals as (
    select
      coalesce(sum(bytes), 0) as used_bytes,
      count(*) as object_count,
      count(*) filter (where size_unknown) as unknown_size_count,
      coalesce(sum(bytes) filter (where mimetype like 'image/%'), 0) as photo_bytes,
      count(*) filter (where mimetype like 'image/%') as photo_count,
      coalesce(sum(bytes) filter (where mimetype like 'video/%'), 0) as video_bytes,
      count(*) filter (where mimetype like 'video/%') as video_count,
      coalesce(sum(bytes) filter (
        where mimetype not like 'image/%' and mimetype not like 'video/%'
      ), 0) as other_bytes,
      count(*) filter (
        where mimetype not like 'image/%' and mimetype not like 'video/%'
      ) as other_count,
      coalesce(round(avg(bytes) filter (where mimetype like 'video/%')), 0)
        as avg_video_bytes,
      coalesce(max(bytes) filter (where mimetype like 'video/%'), 0)
        as max_video_bytes
    from objects
  )
  select jsonb_build_object(
    'usedBytes', t.used_bytes,
    'limitBytes', 1073741824,
    'remainingBytes', greatest(1073741824 - t.used_bytes, 0),
    'percent', round((t.used_bytes * 100.0 / 1073741824)::numeric, 2),
    'objectCount', t.object_count,
    'unknownSizeCount', t.unknown_size_count,
    'photoBytes', t.photo_bytes,
    'videoBytes', t.video_bytes,
    'otherBytes', t.other_bytes,
    'photoCount', t.photo_count,
    'videoCount', t.video_count,
    'otherCount', t.other_count,
    'avgVideoBytes', t.avg_video_bytes,
    'maxVideoBytes', t.max_video_bytes,
    'buckets', jsonb_build_array(jsonb_build_object(
      'bucket', 'sighting-photos',
      'bytes', t.used_bytes,
      'count', t.object_count
    ))
  )
  from totals t;
$$;

-- Admin entry point. security definer runs as the owner (postgres), which
-- can read storage.objects regardless of RLS, so is_admin() is the gate.
-- The error is deliberately generic.
create or replace function public.storage_usage()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'not authorised'
      using errcode = 'insufficient_privilege';
  end if;
  return public.storage_usage_aggregate();
end;
$$;

-- Service entry point for the daily check. No in-function caller check:
-- the execute grant below (service_role only) is the gate.
create or replace function public.storage_usage_service()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select public.storage_usage_aggregate();
$$;

-- Helper: owner-only. The two wrappers call it as the owner
-- (security definer), so revoking everyone else does not break them.
revoke all on function public.storage_usage_aggregate() from public;
revoke all on function public.storage_usage_aggregate() from anon;
revoke all on function public.storage_usage_aggregate() from authenticated;
revoke all on function public.storage_usage_aggregate() from service_role;

-- Admin RPC: signed-in members may call it (non-admins are refused
-- inside); anon/public/service_role may not.
revoke all on function public.storage_usage() from public;
revoke all on function public.storage_usage() from anon;
revoke all on function public.storage_usage() from service_role;
grant execute on function public.storage_usage() to authenticated;

-- Service RPC: service_role only. Granted explicitly even though
-- service_role bypasses RLS -- bypassing RLS does not replace grants.
revoke all on function public.storage_usage_service() from public;
revoke all on function public.storage_usage_service() from anon;
revoke all on function public.storage_usage_service() from authenticated;
grant execute on function public.storage_usage_service() to service_role;

notify pgrst, 'reload schema';
