-- Keep the signed-in PostgREST contract and the existing per-account check.
-- Only the implementation needs write access to the schedule and its lease.
begin;
set local lock_timeout = '5s';
set local search_path = pg_catalog, pg_temp;

do $guard$
declare
  signature constant text := 'upsert_business_dna_analysis_schedule(uuid,boolean,smallint,time without time zone,text)';
  exposed regprocedure := to_regprocedure('public.' || signature);
  internal regprocedure := to_regprocedure('private.' || signature);
begin
  -- Reuse the private schema from the other API facades without granting
  -- access to any schema, table or unrelated routine.
  if not has_schema_privilege('authenticated', 'private', 'USAGE')
     or not has_schema_privilege('service_role', 'private', 'USAGE')
     or has_schema_privilege('anon', 'private', 'USAGE, CREATE')
     or has_schema_privilege('service_role', 'private', 'CREATE')
     or has_schema_privilege('authenticated', 'private', 'CREATE') then
    raise exception 'Unexpected private schema privileges for the analysis schedule';
  end if;

  if exposed is null or (internal is not null and exists (
    select 1 from pg_proc where oid = exposed and prosecdef
  )) then
    raise exception 'Missing or conflicting public analysis schedule function';
  end if;

  -- The reviewed 20260911213822 implementation is moved, never copied.
  -- Normalize checkout line endings when matching the captured catalogue.
  if not exists (
    select 1 from pg_proc
    where oid = coalesce(internal, exposed)
      and prosecdef and proretset
      and prorettype = 'public.business_dna_analysis_schedules'::regtype
      and md5(replace(prosrc, E'\r', '')) = 'c06f18011cfa6d8bad1ca970f3632212'
  ) then
    raise exception 'Unexpected analysis schedule implementation';
  end if;
  if internal is null then
    alter function public.upsert_business_dna_analysis_schedule(uuid, boolean, smallint, time without time zone, text)
      set schema private;
  end if;
end;
$guard$;

alter function private.upsert_business_dna_analysis_schedule(uuid, boolean, smallint, time without time zone, text)
  set search_path = pg_catalog, pg_temp;
revoke all on function private.upsert_business_dna_analysis_schedule(uuid, boolean, smallint, time without time zone, text)
  from public, anon;
grant execute on function private.upsert_business_dna_analysis_schedule(uuid, boolean, smallint, time without time zone, text)
  to authenticated, service_role;

create or replace function public.upsert_business_dna_analysis_schedule(
  p_account_id uuid,
  p_enabled boolean,
  p_day_of_month smallint,
  p_run_time time without time zone,
  p_timezone text
)
returns setof public.business_dna_analysis_schedules
language sql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $rpc$
  select * from private.upsert_business_dna_analysis_schedule(
    p_account_id, p_enabled, p_day_of_month, p_run_time, p_timezone
  );
$rpc$;

revoke all on function public.upsert_business_dna_analysis_schedule(uuid, boolean, smallint, time without time zone, text)
  from public, anon;
grant execute on function public.upsert_business_dna_analysis_schedule(uuid, boolean, smallint, time without time zone, text)
  to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
