-- Private admin pilot only. Admit the durable final intent independently of
-- transient execution capacity. Worker prepare/claim keep every RAM, quota,
-- connection, observation-freshness, authorization and concurrency guard.
BEGIN;
CREATE OR REPLACE FUNCTION site_admin_pilot.site_wordpress_pool_domain_launch_allowed(p_account_id uuid,p_actor_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT coalesce(
  site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id)
  AND EXISTS(SELECT 1 FROM public.inrcy_account_members WHERE account_id=p_account_id AND auth_user_id=p_actor_id)
  AND (
   -- Preserve continuation of this account's already assigned, qualified site.
   EXISTS(SELECT 1 FROM site_admin_pilot.site_wordpress_pool_assignments a
    WHERE a.account_id=p_account_id AND a.status='assigned'
    AND site_admin_pilot.site_sql_pool_common_eligible(a.pool_id,false))
   OR (
    NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_wordpress_pool_assignments
     WHERE account_id=p_account_id AND status IN('reserved','assigned'))
    AND EXISTS(SELECT 1 FROM site_admin_pilot.site_sql_authorities a
     JOIN site_admin_pilot.site_sql_hosting_resources h ON h.hosting_key=a.hosting_key
     WHERE a.state='verified' AND a.tls_verified AND a.provisioning_enabled
      AND h.state='verified'
      AND site_admin_pilot.site_sql_pool_runtime_configured(a.id)
      AND a.worker_memory_budget_bytes>=0 AND a.worker_connection_budget>0)
   )
  ),false);
$$;
REVOKE ALL ON FUNCTION site_admin_pilot.site_wordpress_pool_domain_launch_allowed(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION site_admin_pilot.site_wordpress_pool_domain_launch_allowed(uuid,uuid) TO service_role;
COMMENT ON FUNCTION site_admin_pilot.site_wordpress_pool_domain_launch_allowed(uuid,uuid) IS 'Private approved-admin durable intent admission: verified, explicitly enabled infrastructure or owned qualified assignment. Temporary RAM/connections/quota/freshness gate worker execution, not registration of the final durable demand. Domain ownership/routing/SSL authorization remains required at actual mutation.';
COMMIT;
