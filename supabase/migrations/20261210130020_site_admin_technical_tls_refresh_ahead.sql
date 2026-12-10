-- Private technical TLS maintenance only. Refresh evidence ten minutes before
-- its configured age horizon; eligibility, TTL and real TLS validation stay unchanged.
BEGIN;
CREATE OR REPLACE FUNCTION site_admin_pilot.site_ssl_certificate_due(p_limit integer DEFAULT 20)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('poolId',x.id,'technicalUrl',x.technical_url)
   ORDER BY x.priority,x.observed_at NULLS FIRST,x.id),'[]'::jsonb)
 FROM (
   SELECT u.id,u.technical_url,c.observed_at,
     CASE WHEN NOT EXISTS (
       SELECT 1 FROM site_admin_pilot.site_wordpress_pool_assignments a
       WHERE a.pool_id=u.id AND a.status IN ('reserved','assigned')
     ) THEN 0 ELSE 1 END priority
   FROM site_admin_pilot.site_wordpress_pool u
   LEFT JOIN site_admin_pilot.site_ssl_certificates c ON c.pool_id=u.id
   WHERE u.qualification_status='ready'
     AND (
       NOT site_admin_pilot.site_ssl_certificate_current(u.id)
       OR EXISTS (
         SELECT 1 FROM site_admin_pilot.site_ssl_domains d
         WHERE d.registered_domain='inrcy.fr'
           AND c.observed_at<=statement_timestamp()
             -make_interval(secs=>greatest(0,d.certificate_max_age_seconds-600))
       )
     )
   ORDER BY priority,c.observed_at NULLS FIRST,u.id
   LIMIT greatest(1,least(20,coalesce(p_limit,20)))
 ) x;
$$;
REVOKE ALL ON FUNCTION site_admin_pilot.site_ssl_certificate_due(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION site_admin_pilot.site_ssl_certificate_due(integer) TO service_role;
COMMIT;
