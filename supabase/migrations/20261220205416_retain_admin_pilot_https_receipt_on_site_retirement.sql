-- Retain the completed HTTPS dispatch and its original trace. No other launch can be detached.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
DO $retire$
DECLARE
  receipt site_admin_pilot.site_static_ssl_effects%ROWTYPE;
  pilot CONSTANT uuid := '636340f6-2017-4b1c-b698-49b3e1c7c482';
BEGIN
  SELECT e.* INTO receipt FROM site_admin_pilot.site_static_ssl_effects e
  JOIN site_admin_pilot.site_static_domain_launches l ON l.id=e.launch_id AND l.account_id=e.account_id
  JOIN site_admin_pilot.site_static_sites s ON s.id=l.site_id AND s.account_id=e.account_id
  JOIN site_admin_pilot.site_static_publications p ON p.id=s.current_publication_id AND p.site_id=s.id AND p.account_id=s.account_id
  WHERE e.account_id=pilot AND e.action='attachment' AND e.state='completed'
    AND e.registered_domain='inrcy.fr' AND e.hostname='site-pilote-code.inrcy.fr'
    AND e.created_at='2026-12-11T15:55:01.392564Z' AND e.hostname=l.domain AND l.phase='live'
    AND s.public_domain=l.domain AND s.host_id='ovh-static-002' AND s.version=6
    AND p.status='applied' AND p.manifest_hash='d123d4404a38bfd57f7d438b64048994c07677c7b4e9513ea139ba3c089d9d4b'
  FOR UPDATE OF e,l,s,p;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM site_admin_pilot.assert_admin_scope(pilot,pilot);
  IF (SELECT count(*) FROM site_admin_pilot.site_static_ssl_dispatches WHERE effect_id=receipt.id)<>1
    OR (SELECT count(*) FROM site_admin_pilot.site_static_ssl_effects WHERE launch_id=receipt.launch_id)<>1
    OR EXISTS(SELECT 1 FROM site_admin_pilot.site_domain_orders WHERE launch_id=receipt.launch_id)
    OR EXISTS(SELECT 1 FROM site_admin_pilot.site_domain_quotes WHERE launch_id=receipt.launch_id)
  THEN RAISE EXCEPTION 'Pilot HTTPS state changed'; END IF;

  ALTER TABLE site_admin_pilot.site_static_ssl_effects ADD COLUMN retired_pilot_launch_id uuid;
  EXECUTE format($check$ALTER TABLE site_admin_pilot.site_static_ssl_effects
    ADD CONSTRAINT site_ssl_attachment_trace_required CHECK (
      (launch_id IS NOT NULL AND retired_pilot_launch_id IS NULL AND id<>%1$L::uuid)
      OR (id=%1$L::uuid AND account_id=%2$L::uuid AND state='completed' AND action='attachment'
        AND registered_domain='inrcy.fr' AND hostname='site-pilote-code.inrcy.fr'
        AND ((launch_id IS NOT DISTINCT FROM %3$L::uuid AND retired_pilot_launch_id IS NULL)
        OR (launch_id IS NULL AND retired_pilot_launch_id IS NOT DISTINCT FROM %3$L::uuid))))$check$,
      receipt.id,pilot,receipt.launch_id);
  ALTER TABLE site_admin_pilot.site_static_ssl_effects ALTER COLUMN launch_id DROP NOT NULL;
  UPDATE site_admin_pilot.site_static_ssl_effects SET retired_pilot_launch_id=launch_id,launch_id=NULL
    WHERE id=receipt.id AND launch_id=receipt.launch_id AND account_id=pilot;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pilot HTTPS trace was not archived'; END IF;
END;
$retire$;
