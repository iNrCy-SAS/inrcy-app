BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

-- Each site operation retains its identity and resolves to at most one Studio receipt.
-- A NULL key denotes historical operations or a verified, exempt pilot owner.
ALTER TABLE public.inrcy_site_edit_operations ADD COLUMN studio_key uuid;
CREATE UNIQUE INDEX inrcy_site_operation_studio_key ON public.inrcy_site_edit_operations(account_id,studio_key)
 WHERE studio_key IS NOT NULL;

CREATE FUNCTION public.inrcy_site_format_cost(p_pages integer) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN p_pages BETWEEN 1 AND 4 THEN 500 WHEN p_pages BETWEEN 5 AND 6 THEN 800 WHEN p_pages BETWEEN 7 AND 8 THEN 1000 END
$$;
REVOKE ALL ON FUNCTION public.inrcy_site_format_cost(integer) FROM PUBLIC,anon,authenticated,service_role;

-- Checking access must not open or lock Studio's wallet before the journal/account locks.
CREATE FUNCTION public.inrcy_site_assert_edit_access(p_account_id uuid,p_actor_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid THEN
  PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 ELSIF site_pro_creation.premium_active(p_account_id,p_actor_id) IS DISTINCT FROM true THEN RAISE EXCEPTION 'SITE_ACCESS_DENIED'; END IF;
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_assert_edit_access(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_site_assert_edit_access(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.inrcy_site_workspace_edit_window(p_account_id uuid,p_actor_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM public.inrcy_site_assert_edit_access(p_account_id,p_actor_id);
 IF public.inrcy_site_verified_admin(p_account_id,p_actor_id) THEN
  RETURN public.inrcy_site_edit_window_at(p_account_id,statement_timestamp())||jsonb_build_object('wallet','studio');
 END IF;
 RETURN public.inrcy_site_studio_balance(p_account_id,p_actor_id)
   ||jsonb_build_object('accountId',p_account_id,'wallet','studio','unlimited',false);
END; $$;

CREATE FUNCTION public.inrcy_site_record_priced_edit(p_account_id uuid,p_actor_id uuid,p_channel text,p_key uuid,p_input_hash text,p_event text,p_cost integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r public.inrcy_site_edit_operations;  target_state text;
 wallet_key uuid;
BEGIN
 IF p_key IS NULL OR p_actor_id IS NULL OR p_input_hash IS NULL OR p_input_hash !~ '^[0-9a-f]{64}$'
  OR p_channel IS NULL OR p_channel NOT IN('global','native','wordpress','photo') OR p_event IS NULL OR p_event NOT IN('reserve','complete','release')
  THEN RAISE EXCEPTION 'SITE_INVALID_REQUEST'; END IF;
 IF p_event='reserve' THEN
  INSERT INTO public.inrcy_site_edit_cycles(account_id,anchor_at) VALUES(p_account_id,clock_timestamp()) ON CONFLICT DO NOTHING;
 END IF;
 PERFORM 1 FROM public.inrcy_site_edit_cycles WHERE account_id=p_account_id FOR UPDATE;
 SELECT * INTO r FROM public.inrcy_site_edit_operations WHERE account_id=p_account_id AND channel=p_channel AND request_key=p_key;
 IF FOUND THEN
  IF r.actor_id<>p_actor_id OR r.input_hash<>p_input_hash
   OR (p_event='reserve' AND r.studio_key IS NOT NULL AND r.cost IS DISTINCT FROM p_cost) THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
  IF p_event='reserve' THEN RETURN jsonb_build_object('state',r.state,'claimed',false); END IF;
  target_state:=CASE p_event WHEN 'complete' THEN 'completed' ELSE 'released' END;
  IF r.state=target_state THEN RETURN jsonb_build_object('state',r.state,'claimed',false); END IF;
  IF r.state<>'reserved' THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
  -- Old operations finish against their original allowance, with no second charge.
  IF r.studio_key IS NOT NULL THEN
   PERFORM public.inrcy_site_studio_wallet(p_account_id,p_actor_id,r.studio_key,p_input_hash,p_event,r.cost);
  END IF;
  UPDATE public.inrcy_site_edit_operations SET state=target_state WHERE account_id=p_account_id AND channel=p_channel AND request_key=p_key;
  RETURN jsonb_build_object('state',target_state,'claimed',false);
 END IF;
 IF p_event<>'reserve' THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
 IF p_cost IS NULL OR NOT (CASE p_channel WHEN 'global' THEN p_cost IN (200,300,500,800,1000)
   WHEN 'photo' THEN p_cost=5 ELSE p_cost IN (5,20) END) THEN RAISE EXCEPTION 'SITE_INVALID_REQUEST'; END IF;
 IF NOT public.inrcy_site_verified_admin(p_account_id,p_actor_id) THEN
  wallet_key:=gen_random_uuid();
  BEGIN
   PERFORM public.inrcy_site_studio_wallet(p_account_id,p_actor_id,wallet_key,p_input_hash,'reserve',p_cost);
  EXCEPTION WHEN raise_exception THEN
   IF SQLERRM='SITE_EDIT_WINDOW_EXHAUSTED' AND p_channel='global' THEN RAISE EXCEPTION 'SITE_GENERATION_CREDITS_INSUFFICIENT'; END IF;
   RAISE;
  END;
 END IF;
 INSERT INTO public.inrcy_site_edit_operations(account_id,channel,request_key,actor_id,input_hash,cycle_start,cost,state,studio_key)
 VALUES(p_account_id,p_channel,p_key,p_actor_id,p_input_hash,clock_timestamp(),p_cost,'reserved',wallet_key);
 RETURN jsonb_build_object('state','reserved','claimed',true);
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_record_priced_edit(uuid,uuid,text,uuid,text,text,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.inrcy_site_record_edit(p_account_id uuid,p_actor_id uuid,p_channel text,p_key uuid,p_input_hash text,p_event text)
RETURNS jsonb LANGUAGE sql SET search_path='' AS $$
 SELECT public.inrcy_site_record_priced_edit(p_account_id,p_actor_id,p_channel,p_key,p_input_hash,p_event,5)
$$;

CREATE OR REPLACE FUNCTION public.inrcy_site_workspace_edit_operation(p_account_id uuid,p_actor_id uuid,p_key uuid,p_input_hash text,p_event text,p_cost integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_event='reserve' THEN
  PERFORM public.inrcy_site_assert_edit_access(p_account_id,p_actor_id);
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
 RETURN public.inrcy_site_record_priced_edit(p_account_id,p_actor_id,'wordpress',p_key,p_input_hash,p_event,p_cost);
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_workspace_edit_operation(uuid,uuid,uuid,text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_site_workspace_edit_operation(uuid,uuid,uuid,text,text,integer) TO service_role;

-- Continue to settle in-flight WordPress proposals from the previous release.
CREATE OR REPLACE FUNCTION public.inrcy_site_workspace_edit_operation(p_account_id uuid,p_actor_id uuid,p_key uuid,p_input_hash text,p_event text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_event='reserve' THEN
  PERFORM public.inrcy_site_assert_edit_access(p_account_id,p_actor_id);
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

CREATE OR REPLACE FUNCTION public.inrcy_site_generation_window_on_journal() RETURNS trigger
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
    target:=CASE WHEN NEW.operation='generate' THEN coalesce(jsonb_array_length(nullif(frozen#>'{preferences,pages}','null'::jsonb)),4)
      ELSE (frozen#>>'{redesign,pageCount}')::integer END;
    PERFORM public.inrcy_site_record_priced_edit(NEW.account_id,NEW.actor_id,'global',operation_key,NEW.input_hash,'reserve',
      public.inrcy_site_format_cost(target));
   END IF;
  END IF;
 ELSIF OLD.result IS NULL AND NEW.result IS NOT NULL AND public.inrcy_site_is_global_generation(NEW.operation,frozen) THEN
  -- The result, its native identity guard and this timestamp commit atomically.
  INSERT INTO public.inrcy_site_generation_windows(account_id,accepted_at) VALUES(NEW.account_id,clock_timestamp())
   ON CONFLICT(account_id) DO UPDATE SET accepted_at=greatest(public.inrcy_site_generation_windows.accepted_at,excluded.accepted_at);
 ELSIF OLD.external_started_at IS NULL AND NEW.external_started_at IS NOT NULL AND NEW.operation='refine' AND frozen#>>'{redesign,mode}'='extend' THEN
  target:=CASE frozen#>'{redesign,pageCount}' WHEN '4'::jsonb THEN 4 WHEN '6'::jsonb THEN 6 WHEN '8'::jsonb THEN 8 END;
  -- A replayed smaller snapshot cannot reopen an extension already granted to this base.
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
  -- The authorized source and destination come from the locked base, never a browser quote.
  INSERT INTO public.inrcy_site_plan_attempts(account_id,journal_id,attempt) VALUES(NEW.account_id,NEW.id,NEW.attempt) RETURNING edit_key INTO operation_key;
  PERFORM public.inrcy_site_record_priced_edit(NEW.account_id,NEW.actor_id,'global',operation_key,NEW.input_hash,'reserve',
    public.inrcy_site_format_cost(target)-public.inrcy_site_format_cost(source_count));
 END IF;
 RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.inrcy_site_edit_on_journal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE event text; key uuid; channel_name text;
BEGIN
 IF TG_TABLE_SCHEMA NOT IN('site_admin_pilot','site_pro_creation') THEN RAISE EXCEPTION 'SITE_ACCESS_DENIED'; END IF;
 channel_name:=CASE WHEN public.inrcy_site_is_global_generation(NEW.operation,NEW.input_serialized::jsonb)
   OR NEW.input_serialized::jsonb#>>'{redesign,mode}'='extend' THEN 'global' ELSE 'native' END;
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
 PERFORM public.inrcy_site_record_priced_edit(NEW.account_id,NEW.actor_id,channel_name,key,NEW.input_hash,event,
   CASE WHEN NEW.input_serialized::jsonb->>'refinementMode'='seo' THEN 20 ELSE 5 END);
 RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.inrcy_site_workspace_generation_included(p_account_id uuid,p_actor_id uuid,p_journal_id uuid,p_attempt integer)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE schema_name text; included boolean;
BEGIN
 PERFORM public.inrcy_site_assert_edit_access(p_account_id,p_actor_id);
 schema_name:=CASE WHEN p_account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid THEN 'site_admin_pilot' ELSE 'site_pro_creation' END;
 EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.inrcy_site_plan_attempts a JOIN %I.site_generation_journals j
  ON (j.account_id,j.id,j.attempt)=(a.account_id,a.journal_id,a.attempt) WHERE a.account_id=$1 AND j.actor_id=$2
  AND j.id=$3 AND j.attempt=$4 AND j.external_started_at IS NOT NULL)',schema_name)
 INTO included USING p_account_id,p_actor_id,p_journal_id,p_attempt;
 RETURN included;
END; $$;

CREATE OR REPLACE FUNCTION public.inrcy_site_workspace_photo_slot(p_account_id uuid,p_actor_id uuid,p_project_id text,p_project_hash text,p_slot integer,p_request_id uuid,p_input_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE schema_name text; j record; existing public.inrcy_site_photo_slots;
BEGIN
 PERFORM public.inrcy_site_assert_edit_access(p_account_id,p_actor_id);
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

CREATE OR REPLACE FUNCTION public.inrcy_site_workspace_photo_edit(p_account_id uuid,p_actor_id uuid,p_key uuid,p_input_hash text,p_event text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_event='reserve' THEN
  PERFORM public.inrcy_site_assert_edit_access(p_account_id,p_actor_id);
  PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.inrcy_site_photo_slots WHERE account_id=p_account_id AND request_id=p_key) THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.inrcy_site_edit_operations WHERE account_id=p_account_id AND channel='photo' AND request_key=p_key) THEN
   PERFORM 1 FROM public.inrcy_site_workspace_paths WHERE account_id=p_account_id AND path='create' FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'SITE_WORKSPACE_PATH_CONFLICT'; END IF;
  END IF;
 END IF;
 RETURN public.inrcy_site_record_edit(p_account_id,p_actor_id,'photo',p_key,p_input_hash,p_event);
END; $$;

CREATE OR REPLACE FUNCTION public.inrcy_site_workspace_photo_job(p_account_id uuid,p_actor_id uuid,p_request_id uuid,
  p_input_hash text,p_project_id text,p_project_hash text,p_slot integer,p_edition text,p_event text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare job public.inrcy_site_workspace_photo_jobs%rowtype; receipt jsonb; claimed boolean:=false;
begin
  perform public.inrcy_site_assert_edit_access(p_account_id,p_actor_id);
  if p_request_id is null or p_input_hash is null or p_input_hash !~ '^[0-9a-f]{64}$' or p_project_hash is null
    or p_project_hash !~ '^[0-9a-f]{64}$' or p_project_id is null or length(p_project_id) not between 1 and 100
    or p_slot is not null and p_slot not between 0 and 29 or p_edition is null or p_edition not in ('basic','standard','premium','founder')
    or p_event is null or p_event not in ('reserve','dispatch','release') then raise exception 'SITE_INVALID_REQUEST'; end if;
  perform pg_advisory_xact_lock(hashtextextended('site-web-photo:'||p_account_id::text||':'||p_request_id::text,0));
  select * into job from public.inrcy_site_workspace_photo_jobs where account_id=p_account_id and request_id=p_request_id for update;
  if found then
    if job.input_hash<>p_input_hash or job.project_id<>p_project_id or job.project_hash<>p_project_hash or job.slot is distinct from p_slot
      or job.actor_id<>p_actor_id then raise exception 'SITE_EDIT_WINDOW_CONFLICT'; end if;
  elsif p_event='reserve' then
    -- A pre-upgrade dispatch stays with the wallet under which it started.
    if exists(select from public.ai_media_generation_jobs where account_id=p_account_id and request_key=p_request_id::text)
      then raise exception 'SITE_EDIT_WINDOW_CONFLICT'; end if;
    if p_slot is not null then
      receipt:=public.inrcy_site_workspace_photo_slot(p_account_id,p_actor_id,p_project_id,p_project_hash,p_slot,p_request_id,p_input_hash);
      if (receipt->>'included') is distinct from 'true' then raise exception 'SITE_CREATION_SLOT_UNAVAILABLE'; end if;
    else
      receipt:=public.inrcy_site_workspace_photo_edit(p_account_id,p_actor_id,p_request_id,p_input_hash,'reserve');
      if (receipt->>'claimed') is distinct from 'true' then raise exception 'SITE_EDIT_WINDOW_CONFLICT'; end if;
    end if;
    insert into public.inrcy_site_workspace_photo_jobs(account_id,actor_id,request_id,input_hash,project_id,project_hash,slot,state,edition)
      values(p_account_id,p_actor_id,p_request_id,p_input_hash,p_project_id,p_project_hash,p_slot,'reserved',p_edition) returning * into job;
    claimed:=true;
  else raise exception 'SITE_EDIT_WINDOW_CONFLICT';
  end if;
  if p_event='dispatch' and job.state='reserved' then
    update public.inrcy_site_workspace_photo_jobs set state='dispatched' where id=job.id returning * into job;
    claimed:=true;
  elsif p_event='release' and job.state='reserved' then
    if job.slot is null then perform public.inrcy_site_workspace_photo_edit(job.account_id,job.actor_id,job.request_id,job.input_hash,'release'); end if;
    update public.inrcy_site_workspace_photo_jobs set state='released' where id=job.id returning * into job;
  elsif p_event='reserve' and job.state='released' and job.slot is not null then
    -- The prior worker returned before dispatch, so reusing its included slot is safe.
    update public.inrcy_site_workspace_photo_jobs set state='reserved' where id=job.id returning * into job;
    claimed:=true;
  end if;
  return jsonb_build_object('jobId',job.id,'state',job.state,'claimed',claimed);
end $$;

NOTIFY pgrst,'reload schema';
COMMIT;
