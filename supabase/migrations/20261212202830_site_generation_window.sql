BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

-- Retire only the intake routines. Historical bases, snapshots and their
-- attestations are still required to manage a previously published site.
DROP FUNCTION public.inrcy_pro_site_base_import_claim(uuid,uuid,text,text,integer,boolean);
DROP FUNCTION site_pro_creation.site_base_import_claim(uuid,uuid,text,text,integer,boolean);
DROP FUNCTION site_admin_pilot.site_base_import_claim(uuid,uuid,text,text,integer,boolean);

LOCK TABLE site_admin_pilot.site_generation_journals,site_pro_creation.site_generation_journals IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE public.inrcy_site_generation_windows (
 account_id uuid PRIMARY KEY REFERENCES public.inrcy_accounts(id) ON DELETE CASCADE,
 accepted_at timestamptz NOT NULL
);
ALTER TABLE public.inrcy_site_generation_windows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inrcy_site_generation_windows FROM PUBLIC,anon,authenticated,service_role;

-- An explicit per-attempt marker distinguishes new included operations from
-- old wallet reservations, even on the first request arriving after migration.
CREATE TABLE public.inrcy_site_plan_attempts(
 account_id uuid NOT NULL REFERENCES public.inrcy_accounts(id) ON DELETE CASCADE,
 journal_id uuid NOT NULL, attempt integer NOT NULL CHECK(attempt>0),
 edit_key uuid NOT NULL DEFAULT gen_random_uuid(), PRIMARY KEY(account_id,journal_id,attempt)
);
ALTER TABLE public.inrcy_site_plan_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inrcy_site_plan_attempts FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.inrcy_site_is_global_generation(operation text, frozen jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT operation='generate' OR operation='refine' AND coalesce(frozen#>>'{redesign,mode}','')='rebuild'
$$;
REVOKE ALL ON FUNCTION public.inrcy_site_is_global_generation(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Older journals have no separate result timestamp. Last completed/staged
-- result supplies the historical anchor once; later reconciliation cannot renew it.
INSERT INTO public.inrcy_site_generation_windows(account_id,accepted_at)
SELECT account_id,max(accepted_at) FROM (
 SELECT account_id,coalesce(completed_at,updated_at) AS accepted_at FROM site_admin_pilot.site_generation_journals
 WHERE result IS NOT NULL AND public.inrcy_site_is_global_generation(operation,input_serialized::jsonb)
 UNION ALL
 SELECT account_id,coalesce(completed_at,updated_at) FROM site_pro_creation.site_generation_journals
 WHERE result IS NOT NULL AND public.inrcy_site_is_global_generation(operation,input_serialized::jsonb)
) completed GROUP BY account_id;

CREATE FUNCTION public.inrcy_site_generation_window_at(p_account_id uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH cutoff AS (SELECT accepted_at+interval '720 hours' AS until FROM public.inrcy_site_generation_windows WHERE account_id=p_account_id),
 active AS (
  SELECT 1 FROM site_admin_pilot.site_generation_journals WHERE account_id=p_account_id
   AND status IN('processing','unknown') AND result IS NULL AND (status='unknown' OR external_started_at IS NOT NULL OR lease_expires_at>p_at)
   AND public.inrcy_site_is_global_generation(operation,input_serialized::jsonb)
  UNION ALL
  SELECT 1 FROM site_pro_creation.site_generation_journals WHERE account_id=p_account_id
   AND status IN('processing','unknown') AND result IS NULL AND (status='unknown' OR external_started_at IS NOT NULL OR lease_expires_at>p_at)
   AND public.inrcy_site_is_global_generation(operation,input_serialized::jsonb)
 )
 SELECT jsonb_build_object('accountId',p_account_id,'available',NOT EXISTS(SELECT 1 FROM cutoff WHERE until>p_at) AND NOT EXISTS(SELECT 1 FROM active),
  'nextEligibleAt',(SELECT until FROM cutoff WHERE until>p_at),'pending',EXISTS(SELECT 1 FROM active))
$$;
REVOKE ALL ON FUNCTION public.inrcy_site_generation_window_at(uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.inrcy_site_workspace_generation_window(p_account_id uuid,p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid THEN
  PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 ELSIF site_pro_creation.premium_active(p_account_id,p_actor_id) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'SITE_ACCESS_DENIED';
 END IF;
 RETURN public.inrcy_site_generation_window_at(p_account_id,statement_timestamp());
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_workspace_generation_window(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_site_workspace_generation_window(uuid,uuid) TO service_role;

CREATE FUNCTION public.inrcy_site_generation_window_on_journal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE state jsonb; frozen jsonb:=NEW.input_serialized::jsonb; target integer; source_count integer; operation_key uuid;
BEGIN
 IF TG_TABLE_SCHEMA NOT IN('site_admin_pilot','site_pro_creation') THEN RAISE EXCEPTION 'SITE_ACCESS_DENIED'; END IF;
 IF TG_OP='INSERT' OR OLD.attempt IS DISTINCT FROM NEW.attempt THEN
  IF public.inrcy_site_is_global_generation(NEW.operation,frozen) THEN
   -- Both journal_begin RPCs already lock this account and return an exact replay
   -- before insertion. The same row also serializes any other trusted insertion.
   PERFORM 1 FROM public.inrcy_accounts WHERE id=NEW.account_id FOR UPDATE;
   state:=public.inrcy_site_generation_window_at(NEW.account_id,clock_timestamp());
   IF state->'available'<>'true'::jsonb THEN RAISE EXCEPTION 'SITE_GENERATION_WINDOW_ACTIVE'; END IF;
  END IF;
  IF public.inrcy_site_is_global_generation(NEW.operation,frozen)
    OR NEW.operation='refine' AND coalesce(frozen#>>'{redesign,mode}','')<>'extend' THEN
   INSERT INTO public.inrcy_site_plan_attempts(account_id,journal_id,attempt) VALUES(NEW.account_id,NEW.id,NEW.attempt) RETURNING edit_key INTO operation_key;
   IF public.inrcy_site_is_global_generation(NEW.operation,frozen) THEN
    PERFORM public.inrcy_site_record_edit(NEW.account_id,NEW.actor_id,'global',operation_key,NEW.input_hash,'reserve');
   END IF;
  END IF;
 ELSIF OLD.result IS NULL AND NEW.result IS NOT NULL AND public.inrcy_site_is_global_generation(NEW.operation,frozen) THEN
  -- The result, its native identity guard and this timestamp commit atomically.
  INSERT INTO public.inrcy_site_generation_windows(account_id,accepted_at) VALUES(NEW.account_id,clock_timestamp())
   ON CONFLICT(account_id) DO UPDATE SET accepted_at=greatest(public.inrcy_site_generation_windows.accepted_at,excluded.accepted_at);
 ELSIF OLD.external_started_at IS NULL AND NEW.external_started_at IS NOT NULL AND NEW.operation='refine' AND frozen#>>'{redesign,mode}'='extend' THEN
  target:=CASE frozen#>'{redesign,pageCount}' WHEN '4'::jsonb THEN 4 WHEN '6'::jsonb THEN 6 WHEN '8'::jsonb THEN 8 END;
  -- A replayed smaller snapshot cannot reopen a free extension already granted to this base.
  -- Applications normally save their exact source draft before revision_authorize pins it.
  EXECUTE format($guard$
   SELECT greatest(b.allowed_pages,jsonb_array_length(s.project->'pages')) FROM %1$I.site_account_bases b
   CROSS JOIN LATERAL (
    SELECT d.project FROM %1$I.site_creation_drafts d WHERE d.account_id=b.account_id AND d.project_hash=$3 AND d.project->>'id'=b.project_id
    UNION ALL SELECT j.result FROM %1$I.site_generation_journals j WHERE j.account_id=b.account_id AND j.result_hash=$3 AND j.result->>'id'=b.project_id
    UNION ALL SELECT p.project FROM %2$s p WHERE p.account_id=b.account_id AND p.status='applied' AND p.project_hash=$3 AND p.project->>'id'=b.project_id
    %3$s
   ) s WHERE b.account_id=$1 AND b.extension_journal=$2 AND b.extension_pages=$4 LIMIT 1
  $guard$,TG_TABLE_SCHEMA,
    CASE TG_TABLE_SCHEMA WHEN 'site_admin_pilot' THEN 'site_admin_pilot.site_static_publications' ELSE 'public.inrcy_pro_site_static_publications' END,
    CASE TG_TABLE_SCHEMA WHEN 'site_admin_pilot' THEN 'UNION ALL SELECT p.project FROM site_admin_pilot.site_creation_publications p WHERE p.account_id=b.account_id AND p.status=''applied'' AND p.project_hash=$3 AND p.project->>''id''=b.project_id' ELSE '' END)
   INTO source_count USING NEW.account_id,NEW.id,frozen->>'sourceProjectHash',target;
  IF target IS NULL OR source_count IS NULL OR source_count>=target THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
 END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_generation_window_on_journal() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER z_site_generation_window BEFORE INSERT OR UPDATE OF attempt,external_started_at,result ON site_admin_pilot.site_generation_journals
FOR EACH ROW EXECUTE FUNCTION public.inrcy_site_generation_window_on_journal();
CREATE TRIGGER z_site_generation_window BEFORE INSERT OR UPDATE OF attempt,external_started_at,result ON site_pro_creation.site_generation_journals
FOR EACH ROW EXECUTE FUNCTION public.inrcy_site_generation_window_on_journal();

CREATE TABLE public.inrcy_site_edit_cycles(
 account_id uuid PRIMARY KEY REFERENCES public.inrcy_accounts(id) ON DELETE CASCADE,
 anchor_at timestamptz NOT NULL
);
CREATE TABLE public.inrcy_site_edit_operations(
 account_id uuid NOT NULL REFERENCES public.inrcy_site_edit_cycles(account_id) ON DELETE CASCADE,
 channel text NOT NULL CHECK(channel IN('global','native','wordpress','photo')),
 request_key uuid NOT NULL,
 actor_id uuid NOT NULL,
 input_hash text NOT NULL CHECK(input_hash ~ '^[0-9a-f]{64}$'),
 cycle_start timestamptz NOT NULL,
 cost integer NOT NULL CHECK(cost>0),
 state text NOT NULL CHECK(state IN('reserved','completed','released')),
 PRIMARY KEY(account_id,channel,request_key)
);
CREATE INDEX inrcy_site_edits_by_cycle ON public.inrcy_site_edit_operations(account_id,cycle_start) WHERE state<>'released';
ALTER TABLE public.inrcy_site_edit_cycles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inrcy_site_edit_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inrcy_site_edit_cycles,public.inrcy_site_edit_operations FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.inrcy_site_edit_window_at(p_account_id uuid,p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH policy AS (SELECT 50 AS allowance,interval '720 hours' AS duration),
 cycle AS (SELECT date_bin(duration,p_at,anchor_at) AS start_at FROM public.inrcy_site_edit_cycles,policy WHERE account_id=p_account_id),
 usage AS (SELECT coalesce(sum(cost),0) AS used,coalesce(sum(cost) FILTER(WHERE state='reserved'),0) AS reserved FROM public.inrcy_site_edit_operations
  WHERE account_id=p_account_id AND cycle_start=(SELECT start_at FROM cycle) AND state<>'released')
 SELECT jsonb_build_object('accountId',p_account_id,'limit',allowance,'remaining',greatest(0,allowance-used),
  'reserved',reserved,'resetsAt',(SELECT start_at+duration FROM cycle)) FROM policy,usage
$$;
REVOKE ALL ON FUNCTION public.inrcy_site_edit_window_at(uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.inrcy_site_workspace_edit_window(p_account_id uuid,p_actor_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid THEN
  PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 ELSIF site_pro_creation.premium_active(p_account_id,p_actor_id) IS DISTINCT FROM true THEN RAISE EXCEPTION 'SITE_ACCESS_DENIED'; END IF;
 RETURN public.inrcy_site_edit_window_at(p_account_id,statement_timestamp());
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_workspace_edit_window(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_site_workspace_edit_window(uuid,uuid) TO service_role;

CREATE FUNCTION public.inrcy_site_record_edit(p_account_id uuid,p_actor_id uuid,p_channel text,p_key uuid,p_input_hash text,p_event text)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r public.inrcy_site_edit_operations; anchor timestamptz; t timestamptz; target_state text;
 cost integer:=CASE WHEN p_channel='global' THEN 40 ELSE 1 END;
BEGIN
 IF p_key IS NULL OR p_actor_id IS NULL OR p_input_hash IS NULL OR p_input_hash !~ '^[0-9a-f]{64}$'
  OR p_channel IS NULL OR p_channel NOT IN('global','native','wordpress','photo') OR p_event IS NULL OR p_event NOT IN('reserve','complete','release')
  THEN RAISE EXCEPTION 'SITE_INVALID_REQUEST'; END IF;
 IF p_event='reserve' THEN
  INSERT INTO public.inrcy_site_edit_cycles(account_id,anchor_at) VALUES(p_account_id,clock_timestamp()) ON CONFLICT DO NOTHING;
 END IF;
 SELECT anchor_at INTO anchor FROM public.inrcy_site_edit_cycles WHERE account_id=p_account_id FOR UPDATE;
 SELECT * INTO r FROM public.inrcy_site_edit_operations WHERE account_id=p_account_id AND channel=p_channel AND request_key=p_key;
 IF FOUND THEN
  IF r.actor_id<>p_actor_id OR r.input_hash<>p_input_hash THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
  IF p_event='reserve' THEN RETURN jsonb_build_object('state',r.state,'claimed',false); END IF;
  target_state:=CASE p_event WHEN 'complete' THEN 'completed' ELSE 'released' END;
  IF r.state=target_state THEN RETURN jsonb_build_object('state',r.state,'claimed',false); END IF;
  IF r.state<>'reserved' THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
  UPDATE public.inrcy_site_edit_operations SET state=target_state WHERE account_id=p_account_id AND channel=p_channel AND request_key=p_key;
  RETURN jsonb_build_object('state',target_state,'claimed',false);
 END IF;
 IF p_event<>'reserve' THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
 t:=clock_timestamp();
 IF (public.inrcy_site_edit_window_at(p_account_id,t)->>'remaining')::integer<cost THEN
  IF p_channel='global' THEN RAISE EXCEPTION 'SITE_GENERATION_CREDITS_INSUFFICIENT'; END IF;
  RAISE EXCEPTION 'SITE_EDIT_WINDOW_EXHAUSTED';
 END IF;
 INSERT INTO public.inrcy_site_edit_operations(account_id,channel,request_key,actor_id,input_hash,cycle_start,cost,state)
 VALUES(p_account_id,p_channel,p_key,p_actor_id,p_input_hash,date_bin(interval '720 hours',t,anchor),cost,'reserved');
 RETURN jsonb_build_object('state','reserved','claimed',true);
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_record_edit(uuid,uuid,text,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.inrcy_site_workspace_edit_operation(p_account_id uuid,p_actor_id uuid,p_key uuid,p_input_hash text,p_event text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_event='reserve' THEN
  PERFORM public.inrcy_site_workspace_edit_window(p_account_id,p_actor_id);
  -- Same ordering as the native journal and workspace reset: account, path,
  -- wallet cycle. Concurrent changes never invert membership and balance locks.
  PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
  IF NOT EXISTS(SELECT 1 FROM public.inrcy_site_edit_operations WHERE account_id=p_account_id AND channel='wordpress' AND request_key=p_key) THEN
   PERFORM 1 FROM public.inrcy_site_workspace_paths WHERE account_id=p_account_id AND path='connect' FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'SITE_WORKSPACE_PATH_CONFLICT'; END IF;
  END IF;
 END IF;
 -- A server settling its previously admitted proposal uses its exact actor and
 -- operation identity even if the contract or selected path changed meanwhile.
 RETURN public.inrcy_site_record_edit(p_account_id,p_actor_id,'wordpress',p_key,p_input_hash,p_event);
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_workspace_edit_operation(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_site_workspace_edit_operation(uuid,uuid,uuid,text,text) TO service_role;

CREATE FUNCTION public.inrcy_site_edit_on_journal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE event text; key uuid; channel_name text;
BEGIN
 IF TG_TABLE_SCHEMA NOT IN('site_admin_pilot','site_pro_creation') THEN RAISE EXCEPTION 'SITE_ACCESS_DENIED'; END IF;
 IF coalesce(NEW.input_serialized::jsonb#>>'{redesign,mode}','')='extend' THEN RETURN NEW; END IF;
 channel_name:=CASE WHEN public.inrcy_site_is_global_generation(NEW.operation,NEW.input_serialized::jsonb) THEN 'global' ELSE 'native' END;
 SELECT edit_key INTO key FROM public.inrcy_site_plan_attempts WHERE account_id=NEW.account_id AND journal_id=NEW.id AND attempt=NEW.attempt;
 IF key IS NULL THEN RETURN NEW; END IF;
 IF channel_name='native' AND OLD.external_started_at IS NULL AND NEW.external_started_at IS NOT NULL THEN event:='reserve';
 ELSIF OLD.result IS NULL AND NEW.result IS NOT NULL THEN event:='complete';
 ELSIF OLD.status<>'known_failed' AND NEW.status='known_failed' AND NEW.result IS NULL
   AND (NEW.provider_started_at IS NULL OR NEW.error_code IS DISTINCT FROM 'SITE_GENERATION_JOURNAL_ABANDONED') THEN event:='release';
 ELSE RETURN NEW; END IF;
 -- Previously admitted work and failures before their first external action
 -- have no edit reservation. Neither incurs a retroactive charge.
 IF event<>'reserve' AND NOT EXISTS(SELECT 1 FROM public.inrcy_site_edit_operations
  WHERE account_id=NEW.account_id AND channel=channel_name AND request_key=key) THEN RETURN NEW; END IF;
 PERFORM public.inrcy_site_record_edit(NEW.account_id,NEW.actor_id,channel_name,key,NEW.input_hash,event);
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_edit_on_journal() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER z_site_edit_quota BEFORE UPDATE OF external_started_at,result,status ON site_admin_pilot.site_generation_journals
FOR EACH ROW EXECUTE FUNCTION public.inrcy_site_edit_on_journal();
CREATE TRIGGER z_site_edit_quota BEFORE UPDATE OF external_started_at,result,status ON site_pro_creation.site_generation_journals
FOR EACH ROW EXECUTE FUNCTION public.inrcy_site_edit_on_journal();

CREATE FUNCTION public.inrcy_site_workspace_generation_included(p_account_id uuid,p_actor_id uuid,p_journal_id uuid,p_attempt integer)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE schema_name text; included boolean;
BEGIN
 PERFORM public.inrcy_site_workspace_edit_window(p_account_id,p_actor_id);
 schema_name:=CASE WHEN p_account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid THEN 'site_admin_pilot' ELSE 'site_pro_creation' END;
 EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.inrcy_site_plan_attempts a JOIN %I.site_generation_journals j
  ON (j.account_id,j.id,j.attempt)=(a.account_id,a.journal_id,a.attempt) WHERE a.account_id=$1 AND j.actor_id=$2
  AND j.id=$3 AND j.attempt=$4 AND j.external_started_at IS NOT NULL)',schema_name)
 INTO included USING p_account_id,p_actor_id,p_journal_id,p_attempt;
 RETURN included;
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_workspace_generation_included(uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_site_workspace_generation_included(uuid,uuid,uuid,integer) TO service_role;

CREATE TABLE public.inrcy_site_photo_slots(
 account_id uuid NOT NULL, journal_id uuid NOT NULL, attempt integer NOT NULL,
 slot integer NOT NULL CHECK(slot BETWEEN 0 AND 29), request_id uuid NOT NULL, input_hash text NOT NULL CHECK(input_hash ~ '^[0-9a-f]{64}$'),
 PRIMARY KEY(account_id,journal_id,attempt,slot), UNIQUE(account_id,request_id),
 FOREIGN KEY(account_id,journal_id,attempt) REFERENCES public.inrcy_site_plan_attempts(account_id,journal_id,attempt)
);
ALTER TABLE public.inrcy_site_photo_slots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inrcy_site_photo_slots FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.inrcy_site_workspace_photo_slot(p_account_id uuid,p_actor_id uuid,p_project_id text,p_project_hash text,p_slot integer,p_request_id uuid,p_input_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE schema_name text; j record; existing public.inrcy_site_photo_slots;
BEGIN
 PERFORM public.inrcy_site_workspace_edit_window(p_account_id,p_actor_id);
 IF p_project_id IS NULL OR length(p_project_id) NOT BETWEEN 1 AND 100 OR p_project_hash IS NULL OR p_project_hash !~ '^[0-9a-f]{64}$'
  OR p_slot IS NULL OR p_slot NOT BETWEEN 0 AND 29 OR p_request_id IS NULL OR p_input_hash IS NULL OR p_input_hash !~ '^[0-9a-f]{64}$'
  THEN RAISE EXCEPTION 'SITE_INVALID_REQUEST'; END IF;
 PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
 schema_name:=CASE WHEN p_account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid THEN 'site_admin_pilot' ELSE 'site_pro_creation' END;
 EXECUTE format('SELECT j.id,j.attempt,j.result_hash,jsonb_array_length(j.result->''pages'') AS pages FROM %1$I.site_generation_journals j
  JOIN %1$I.site_account_bases b ON b.account_id=j.account_id AND b.project_id=(j.result->>''id'')
  WHERE j.account_id=$1 AND b.project_id=$2 AND j.status=''completed'' AND j.result IS NOT NULL
  AND public.inrcy_site_is_global_generation(j.operation,j.input_serialized::jsonb) ORDER BY j.completed_at DESC,j.id DESC LIMIT 1',schema_name)
 INTO j USING p_account_id,p_project_id;
 IF j.id IS NULL OR j.result_hash<>p_project_hash OR NOT EXISTS(SELECT 1 FROM public.inrcy_site_plan_attempts a
    WHERE a.account_id=p_account_id AND a.journal_id=j.id AND a.attempt=j.attempt) THEN
  RETURN jsonb_build_object('included',false,'journalId',NULL,'slot',p_slot);
 END IF;
 IF j.pages IS NULL OR j.pages NOT BETWEEN 3 AND 8 OR p_slot>=4*j.pages-2 THEN RAISE EXCEPTION 'SITE_INVALID_REQUEST'; END IF;
 SELECT * INTO existing FROM public.inrcy_site_photo_slots WHERE account_id=p_account_id AND request_id=p_request_id;
 IF FOUND THEN
  IF (existing.journal_id,existing.attempt,existing.slot,existing.input_hash) IS DISTINCT FROM (j.id,j.attempt,p_slot,p_input_hash)
   THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
 ELSE
  PERFORM 1 FROM public.inrcy_site_workspace_paths WHERE account_id=p_account_id AND path='create' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SITE_WORKSPACE_PATH_CONFLICT'; END IF;
  IF EXISTS(SELECT 1 FROM public.inrcy_site_edit_operations WHERE account_id=p_account_id AND channel='photo' AND request_key=p_request_id) THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
  INSERT INTO public.inrcy_site_photo_slots VALUES(p_account_id,j.id,j.attempt,p_slot,p_request_id,p_input_hash) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
 END IF;
 RETURN jsonb_build_object('included',true,'journalId',j.id,'slot',p_slot);
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_workspace_photo_slot(uuid,uuid,text,text,integer,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_site_workspace_photo_slot(uuid,uuid,text,text,integer,uuid,text) TO service_role;

CREATE FUNCTION public.inrcy_site_workspace_photo_edit(p_account_id uuid,p_actor_id uuid,p_key uuid,p_input_hash text,p_event text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_event='reserve' THEN
  PERFORM public.inrcy_site_workspace_edit_window(p_account_id,p_actor_id);
  PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.inrcy_site_photo_slots WHERE account_id=p_account_id AND request_id=p_key) THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.inrcy_site_edit_operations WHERE account_id=p_account_id AND channel='photo' AND request_key=p_key) THEN
   PERFORM 1 FROM public.inrcy_site_workspace_paths WHERE account_id=p_account_id AND path='create' FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'SITE_WORKSPACE_PATH_CONFLICT'; END IF;
  END IF;
 END IF;
 RETURN public.inrcy_site_record_edit(p_account_id,p_actor_id,'photo',p_key,p_input_hash,p_event);
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_workspace_photo_edit(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_site_workspace_photo_edit(uuid,uuid,uuid,text,text) TO service_role;
COMMIT;
