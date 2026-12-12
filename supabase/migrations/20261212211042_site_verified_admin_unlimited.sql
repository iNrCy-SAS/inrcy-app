BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

-- Only the original internal account and owner verified by the pilot's existing
-- role/membership guard may use this exception. WordPress roles play no part.
CREATE FUNCTION public.inrcy_site_verified_admin(p_account_id uuid,p_actor_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_account_id IS DISTINCT FROM '636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid OR p_actor_id IS DISTINCT FROM p_account_id THEN RETURN false; END IF;
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_verified_admin(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the existing public RPCs, their actor checks and every tenant's
-- current cycle. These internal queries also drive admission inside the lock.
ALTER FUNCTION public.inrcy_site_edit_window_at(uuid,timestamptz) RENAME TO inrcy_site_bounded_edit_window_at;
CREATE FUNCTION public.inrcy_site_edit_window_at(p_account_id uuid,p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE state jsonb:=public.inrcy_site_bounded_edit_window_at(p_account_id,p_at);
BEGIN
 IF public.inrcy_site_verified_admin(p_account_id,p_account_id) THEN
  RETURN state||jsonb_build_object('unlimited',true,'remaining',state->'limit','reserved',0,'resetsAt',NULL);
 END IF;
 RETURN state||jsonb_build_object('unlimited',false);
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_edit_window_at(uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

ALTER FUNCTION public.inrcy_site_generation_window_at(uuid,timestamptz) RENAME TO inrcy_site_bounded_generation_window_at;
CREATE FUNCTION public.inrcy_site_generation_window_at(p_account_id uuid,p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE state jsonb:=public.inrcy_site_bounded_generation_window_at(p_account_id,p_at);
BEGIN
 IF public.inrcy_site_verified_admin(p_account_id,p_account_id) THEN
  RETURN state||jsonb_build_object('available',NOT (state->>'pending')::boolean,'nextEligibleAt',NULL);
 END IF;
 RETURN state;
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_generation_window_at(uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- Keep a durable zero-cost receipt. Replay, completion, proven failure and
-- image-slot uniqueness retain the same transaction boundaries as paid work.
-- Reservations admitted before this migration keep their exact original cost.
ALTER TABLE public.inrcy_site_edit_operations DROP CONSTRAINT inrcy_site_edit_operations_cost_check;
ALTER TABLE public.inrcy_site_edit_operations ADD CONSTRAINT inrcy_site_edit_operations_cost_check
 CHECK(cost>0 OR (cost=0 AND account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid AND actor_id=account_id));
CREATE FUNCTION public.inrcy_site_price_admin_operation() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF public.inrcy_site_verified_admin(NEW.account_id,NEW.actor_id) THEN NEW.cost:=0; END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_price_admin_operation() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER inrcy_site_price_admin_operation BEFORE INSERT ON public.inrcy_site_edit_operations
FOR EACH ROW EXECUTE FUNCTION public.inrcy_site_price_admin_operation();

-- A zero-cost standalone quote is bound to the same currently verified owner
-- at admission and dispatch. Losing that identity can never charge a wallet.
CREATE FUNCTION public.inrcy_site_workspace_photo_job_unlimited(p_account_id uuid,p_actor_id uuid,p_request_id uuid,
 p_input_hash text,p_project_id text,p_project_hash text,p_slot integer,p_edition text,p_event text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.inrcy_site_verified_admin(p_account_id,p_actor_id) THEN RAISE EXCEPTION 'SITE_ACCESS_DENIED' USING ERRCODE='42501'; END IF;
 RETURN public.inrcy_site_workspace_photo_job(p_account_id,p_actor_id,p_request_id,p_input_hash,p_project_id,p_project_hash,p_slot,p_edition,p_event);
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_workspace_photo_job_unlimited(uuid,uuid,uuid,text,text,text,integer,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_site_workspace_photo_job_unlimited(uuid,uuid,uuid,text,text,text,integer,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.inrcy_site_workspace_photo_finish() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.inrcy_site_workspace_photo_jobs%rowtype; actual_cost integer:=0;
BEGIN
 IF new.source<>'ai_media_generation_draft' OR new.is_active IS DISTINCT FROM false OR new.upload_status<>'uploaded'
    OR new.media_type<>'image' OR new.client_media_key IS NULL OR new.client_media_key !~ '^ai-media:[a-f0-9-]{36}$' THEN RETURN new; END IF;
 SELECT * INTO job FROM public.inrcy_site_workspace_photo_jobs WHERE id=substr(new.client_media_key,10)::uuid AND account_id=new.user_id FOR UPDATE;
 IF NOT FOUND THEN RETURN new; END IF;
 IF job.state='completed' AND job.media_id=new.id THEN RETURN new; END IF;
 IF job.state<>'dispatched' OR new.bucket_name<>'inrcy-pro-media' OR new.storage_path NOT LIKE 'users/'||job.account_id::text||'/ai-generated/image/%'
    THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
 IF job.slot IS NULL THEN
  PERFORM public.inrcy_site_workspace_photo_edit(job.account_id,job.actor_id,job.request_id,job.input_hash,'complete');
  SELECT cost INTO STRICT actual_cost FROM public.inrcy_site_edit_operations
    WHERE account_id=job.account_id AND channel='photo' AND request_key=job.request_id AND actor_id=job.actor_id AND input_hash=job.input_hash AND state='completed';
 END IF;
 INSERT INTO public.ai_media_generation_jobs(id,account_id,actor_auth_user_id,request_key,request_fingerprint,media_kind,surface,
    edition,monthly_limit,quota_period_start,quota_unit,quota_amount,purchased_quota_amount,status,reservation_expires_at,output_media_id,completed_at,metadata)
    VALUES(job.id,job.account_id,job.actor_id,'site-web:'||job.request_id::text,job.input_hash,'image','studio',
      job.edition,1,date_trunc('month',now())::date,'item',1,0,'completed',now()+interval '15 minutes',new.id,now(),
      jsonb_build_object('site_workspace',true,'site_credits',actual_cost));
 UPDATE public.inrcy_site_workspace_photo_jobs SET state='completed',media_id=new.id WHERE id=job.id;
 RETURN new;
END; $$;
COMMIT;
