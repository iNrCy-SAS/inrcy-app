-- Site Web tariff. Only a new reservation uses the new price. Existing
-- operations and receipts keep their original funding split and cost.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

-- Historical prices remain valid on existing rows, including late settlements.
ALTER TABLE public.inrcy_site_studio_receipts
  DROP CONSTRAINT inrcy_site_studio_receipts_cost_check,
  ADD CONSTRAINT inrcy_site_studio_receipts_cost_check
    CHECK (cost IN (5,10,20,30,200,300,400,500,700,800,1000,1200,1500));

-- The generation trigger already derives the number of pages from the
-- authorized journal. Extensions charge the difference between the two tiers.
CREATE OR REPLACE FUNCTION public.inrcy_site_format_cost(p_pages integer) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN p_pages BETWEEN 1 AND 4 THEN 800 WHEN p_pages BETWEEN 5 AND 6 THEN 1200 WHEN p_pages BETWEEN 7 AND 8 THEN 1500 END
$$;

CREATE OR REPLACE FUNCTION public.inrcy_site_studio_wallet(
 p_account_id uuid,p_actor_id uuid,p_key uuid,p_input_hash text,p_event text,p_cost integer
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_receipt public.inrcy_site_studio_receipts%ROWTYPE;
 v_period date;
 v_counter record;
 v_included integer;
 v_purchased integer;
 v_complete boolean:=p_event='complete';
 v_replayed boolean:=false;
 v_kind text;
BEGIN
 IF p_account_id IS NULL OR p_actor_id IS NULL OR p_key IS NULL OR p_input_hash IS NULL
    OR p_input_hash !~ '^[0-9a-f]{64}$' OR p_event IS NULL OR p_event NOT IN ('reserve','complete','release')
    OR p_cost IS NULL OR p_cost NOT IN (5,10,20,30,200,300,400,500,700,800,1000,1200,1500) THEN
  RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT';
 END IF;
 v_period:=public.inrcy_site_studio_period(p_account_id,p_actor_id);
 SELECT r.* INTO v_receipt FROM public.inrcy_site_studio_receipts r
  WHERE r.account_id=p_account_id AND r.edit_key=p_key FOR UPDATE;
 IF NOT FOUND THEN
  IF p_event<>'reserve' OR p_cost NOT IN (10,30,200,300,400,700,800,1200,1500) THEN
   RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT';
  END IF;
  SELECT * INTO STRICT v_counter FROM public.ai_media_credit_counter(p_account_id,v_period);
  -- Manual Studio operations use included credits first and never borrow.
  IF v_counter.remaining_count<p_cost THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_EXHAUSTED'; END IF;
  v_included:=least(p_cost,greatest(v_counter.included_remaining_count,0));
  v_purchased:=p_cost-v_included;
  IF v_purchased>v_counter.purchased_remaining_count THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_EXHAUSTED'; END IF;
  INSERT INTO public.inrcy_site_studio_receipts
    (account_id,edit_key,actor_id,input_hash,cost,period_start,included_amount,purchased_amount)
   VALUES (p_account_id,p_key,p_actor_id,p_input_hash,p_cost,v_period,v_included,v_purchased)
   RETURNING * INTO v_receipt;
  UPDATE public.ai_media_credit_periods SET reserved_count=reserved_count+v_included
   WHERE account_id=p_account_id AND period_start=v_period;
  IF NOT FOUND THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
  UPDATE public.ai_media_credit_wallets SET purchased_reserved=purchased_reserved+v_purchased,updated_at=now()
   WHERE account_id=p_account_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
  v_kind:='reservation';
 ELSIF v_receipt.actor_id<>p_actor_id OR v_receipt.input_hash<>p_input_hash OR v_receipt.cost<>p_cost THEN
  RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT';
 ELSIF p_event='reserve' OR (p_event='complete' AND v_receipt.status='completed')
        OR (p_event='release' AND v_receipt.status='released') THEN
  v_replayed:=true;
 ELSIF v_receipt.status<>'reserved' THEN
  RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT';
 ELSE
  -- A late failure restores only the original allocation, using the native
  -- rollover ceiling and shared-pool debt rules even after a month boundary.
  v_included:=v_receipt.included_amount;
  v_purchased:=v_receipt.purchased_amount;
  PERFORM public.ai_media_credit_release_included(p_account_id,v_receipt.period_start,v_included,v_complete);
  UPDATE public.ai_media_credit_wallets SET purchased_reserved=purchased_reserved-v_purchased,
    purchased_used=purchased_used+CASE WHEN v_complete THEN v_purchased ELSE 0 END,updated_at=now()
   WHERE account_id=p_account_id AND purchased_reserved>=v_purchased;
  IF NOT FOUND THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
  UPDATE public.inrcy_site_studio_receipts SET status=CASE WHEN v_complete THEN 'completed' ELSE 'released' END,
   settled_at=now() WHERE account_id=p_account_id AND edit_key=p_key RETURNING * INTO v_receipt;
  v_kind:=CASE WHEN v_complete THEN 'completion' ELSE 'release' END;
 END IF;
 IF NOT v_replayed THEN
  -- The member-visible ledger carries only a neutral correlation ID. The
  -- request key, input digest and actor stay in the private receipt.
  INSERT INTO public.ai_media_credit_ledger
   (account_id,entry_key,kind,included_used_delta,included_reserved_delta,purchased_used_delta,purchased_reserved_delta,metadata)
  VALUES (p_account_id,'site:'||v_receipt.receipt_id::text||CASE WHEN p_event='reserve' THEN ':reservation' ELSE ':terminal' END,
   v_kind,CASE WHEN v_complete THEN v_included ELSE 0 END,CASE WHEN p_event='reserve' THEN v_included ELSE -v_included END,
   CASE WHEN v_complete THEN v_purchased ELSE 0 END,CASE WHEN p_event='reserve' THEN v_purchased ELSE -v_purchased END,
   jsonb_build_object('surface','site','period_start',v_receipt.period_start,'cost',v_receipt.cost));
 END IF;
 SELECT * INTO STRICT v_counter FROM public.ai_media_credit_counter(p_account_id,v_period);
 RETURN jsonb_build_object('limit',v_counter.limit_count,'remaining',v_counter.remaining_count,'resetsAt',v_counter.reset_at,
   'status',v_receipt.status,'replayed',v_replayed);
END; $$;

CREATE OR REPLACE FUNCTION public.inrcy_site_record_priced_edit(p_account_id uuid,p_actor_id uuid,p_channel text,p_key uuid,p_input_hash text,p_event text,p_cost integer)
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
 IF p_cost IS NULL OR NOT (CASE p_channel WHEN 'global' THEN p_cost IN (300,400,700,800,1200,1500)
   WHEN 'photo' THEN p_cost=10
   WHEN 'wordpress' THEN p_cost IN (10,30,200)
   ELSE p_cost IN (10,30) END) THEN RAISE EXCEPTION 'SITE_INVALID_REQUEST'; END IF;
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

-- Photo jobs and the default WordPress edit use this internal adapter.
CREATE OR REPLACE FUNCTION public.inrcy_site_record_edit(p_account_id uuid,p_actor_id uuid,p_channel text,p_key uuid,p_input_hash text,p_event text)
RETURNS jsonb LANGUAGE sql SET search_path='' AS $$
 SELECT public.inrcy_site_record_priced_edit(p_account_id,p_actor_id,p_channel,p_key,p_input_hash,p_event,10)
$$;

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
   CASE WHEN NEW.input_serialized::jsonb->>'refinementMode'='seo' THEN 30 ELSE 10 END);
 RETURN NEW;
END; $$;

-- Preserve the existing RPC boundary even under permissive default privileges.
REVOKE ALL ON FUNCTION public.inrcy_site_format_cost(integer),
 public.inrcy_site_record_priced_edit(uuid,uuid,text,uuid,text,text,integer),
 public.inrcy_site_record_edit(uuid,uuid,text,uuid,text,text),
 public.inrcy_site_edit_on_journal() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.inrcy_site_studio_wallet(uuid,uuid,uuid,text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_site_studio_wallet(uuid,uuid,uuid,text,text,integer) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
