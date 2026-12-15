-- A dedicated site must not depend on the pilot administrator's subscription.
-- Only change admission to the shared barrier. Preserve the global dispatch
-- budget and all unresolved, in-flight, cooldown and permit checks byte for byte.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $upgrade$
DECLARE
  original text;
  revised text;
  digest text;
  pilot_guard constant text := $pilot$perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);$pilot$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(p.oid),md5(replace(p.prosrc,E'\r\n',E'\n'))
    INTO STRICT original,digest FROM pg_catalog.pg_proc p
    WHERE p.oid='site_admin_pilot.site_ssl_network_barrier(uuid)'::regprocedure AND NOT p.prosecdef;
  revised:=replace(original,pilot_guard,$guard$
 if exists (
    select 1 from site_admin_pilot.site_static_ssl_effects e where e.id=p_effect_id
      and e.account_id<>'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid
 ) then
   -- The calling RPC has already locked this launch and checked fresh ownership,
   -- DNS proof and publication. Resolve the principal exclusively via the journal.
   perform site_admin_pilot.assert_domain_scope(l.account_id,l.actor_id)
     from site_admin_pilot.site_static_ssl_effects e
     join site_admin_pilot.site_static_domain_launches l on l.id=e.launch_id and l.account_id=e.account_id
     where e.id=p_effect_id and l.phase='routing_requested' and l.ownership_verified_at is not null
       and l.domain=e.hostname and l.route_plan->>'sslBudgetScope'=e.registered_domain
       and not exists(select 1 from site_admin_pilot.site_ssl_effects h where h.effect_id=e.id)
       and not exists(select 1 from site_admin_pilot.site_native_gateway_effects g where g.id=e.id);
   if not found then raise exception 'SITE_DOMAIN_CONFLICT'; end if;
 else
   $guard$||pilot_guard||$guard$
 end if;$guard$);
  IF digest IS DISTINCT FROM '77bde717ce66bb4c3059e82936ef2d63' OR original IS NOT DISTINCT FROM revised THEN
    RAISE EXCEPTION 'SITE_DOMAIN_SSL_BARRIER_BASELINE_CHANGED';
  END IF;
  EXECUTE revised;
END;
$upgrade$;
COMMIT;
