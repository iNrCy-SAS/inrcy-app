-- Forward change requested by the operator: invite/reset links return to 24 hours.
-- Coordinate with Supabase Auth mailer_otp_exp=86400; Auth verification wins.
-- Existing consumed/replaced/shorter-expiry token rows are never extended or recreated.
-- Preserve the private definer, service-only ACL and public invoker; no HIBP change.
-- The captured 2026-12-06 baseline and the prior applied one-hour payload remain historical.
-- The migration runner owns the transaction.
set local lock_timeout = '3s';
set local statement_timeout = '5s';
do $precondition$
declare
  v_private oid := to_regprocedure('inrcy_auth_private.password_link_status(text,text,text)');
  v_public oid := to_regprocedure('public.inrcy_password_link_status(text,text,text)');
begin
  if v_private is null or v_public is null then
    raise exception 'INRCY_PASSWORD_LINK_PREFLIGHT_MISSING';
  end if;
  if md5(pg_get_functiondef(v_private)) not in ('85e913403d1bd208ee5e61bf5ebad42d', 'b3da49b539a6d550d88ab29cfb86b54d')
     or md5(pg_get_functiondef(v_public)) <> 'a92a1142d1107ed8f080141eecdf97e9' then
    raise exception 'INRCY_PASSWORD_LINK_PREFLIGHT_DEFINITION_DRIFT';
  end if;
  if exists (
    select 1 from pg_proc p where p.oid in (v_private,v_public)
      and (select array_agg(a.item::text order by a.item::text)
           from unnest(coalesce(p.proacl,acldefault('f',p.proowner))) as a(item))
          is distinct from array['postgres=X/postgres','service_role=X/postgres']
  ) then
    raise exception 'INRCY_PASSWORD_LINK_PREFLIGHT_PRIVILEGE_DRIFT';
  end if;
  if has_function_privilege('anon',v_private,'execute')
     or has_function_privilege('authenticated',v_private,'execute')
     or has_function_privilege('anon',v_public,'execute')
     or has_function_privilege('authenticated',v_public,'execute')
     or not has_function_privilege('service_role',v_private,'execute')
     or not has_function_privilege('service_role',v_public,'execute') then
    raise exception 'INRCY_PASSWORD_LINK_PREFLIGHT_PRIVILEGE_DRIFT';
  end if;
end;
$precondition$;


CREATE OR REPLACE FUNCTION inrcy_auth_private.password_link_status(p_token_hash text, p_mode text, p_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '3s'
AS $function$
declare
  v_expires_at timestamptz;
begin
  if p_mode is null or p_mode not in ('invite', 'reset')
     or p_token_hash is null or length(p_token_hash) not between 32 and 256
     or p_token_hash !~ '^[a-zA-Z0-9_-]+$'
     or (p_email is not null and length(p_email) > 320) then
    return jsonb_build_object('valid', false);
  end if;

  -- one_time_tokens is Auth's source of truth. Once used or replaced, the
  -- matching row disappears; reading legacy users.*_token could revive it.
  select least(
    case when p_mode = 'invite' then u.confirmation_sent_at else u.recovery_sent_at end + interval '24 hours',
    coalesce(t.expires_at, 'infinity'::timestamptz)
  ) into v_expires_at
  from auth.one_time_tokens t
  join auth.users u on u.id = t.user_id
  where t.token_hash = p_token_hash
    and t.token_type::text = case when p_mode = 'invite' then 'confirmation_token' else 'recovery_token' end
    and (nullif(lower(btrim(p_email)), '') is null or lower(u.email) = lower(btrim(p_email)))
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= now())
    and case when p_mode = 'invite' then u.confirmation_sent_at else u.recovery_sent_at end is not null
  limit 1;

  if v_expires_at is null or v_expires_at <= now() then
    return jsonb_build_object('valid', false);
  end if;
  return jsonb_build_object('valid', true, 'expires_at', v_expires_at);
end;
$function$
;
