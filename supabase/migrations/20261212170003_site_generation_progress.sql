BEGIN;
SET LOCAL lock_timeout='2s';

CREATE FUNCTION site_admin_pilot.site_generation_progress(p_account_id uuid, p_actor_id uuid, p_draft_key uuid)
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
  PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
  RETURN ARRAY(
    SELECT DISTINCT st.stage FROM site_admin_pilot.site_generation_journals j
    JOIN site_admin_pilot.site_generation_pipeline_steps st ON st.journal_id=j.id AND st.attempt=j.attempt
    WHERE j.account_id=p_account_id AND j.actor_id=p_actor_id AND j.draft_key=p_draft_key
      AND st.state='completed' AND st.stage IN ('direction','writing','seo')
    ORDER BY st.stage
  );
END;
$$;
REVOKE ALL ON FUNCTION site_admin_pilot.site_generation_progress(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION site_admin_pilot.site_generation_progress(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION site_pro_creation.site_generation_progress(p_account_id uuid, p_actor_id uuid, p_draft_key uuid)
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
  PERFORM site_pro_creation.assert_member_scope(p_account_id,p_actor_id);
  RETURN ARRAY(
    SELECT DISTINCT st.stage FROM site_pro_creation.site_generation_journals j
    JOIN site_pro_creation.site_generation_pipeline_steps st ON st.journal_id=j.id AND st.attempt=j.attempt
    WHERE j.account_id=p_account_id AND j.actor_id=p_actor_id AND j.draft_key=p_draft_key
      AND st.state='completed' AND st.stage IN ('direction','writing','seo')
    ORDER BY st.stage
  );
END;
$$;
REVOKE ALL ON FUNCTION site_pro_creation.site_generation_progress(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION site_pro_creation.site_generation_progress(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.inrcy_pro_site_generation_progress(p_account_id uuid,p_actor_id uuid,p_draft_key uuid)
RETURNS text[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT site_pro_creation.site_generation_progress(p_account_id,p_actor_id,p_draft_key);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_generation_progress(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_generation_progress(uuid,uuid,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
