-- Site operations have no media asset to finalize. Keep only their immutable
-- allocation and lifecycle here. Studio owns all balances, periods and funding.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

DO $$ BEGIN
 IF to_regprocedure('public.get_ai_media_generation_quota_v4(uuid,uuid,text)') IS NULL
   OR to_regprocedure('public.ai_media_credit_counter(uuid,date)') IS NULL
   OR to_regprocedure('public.ai_media_credit_release_included(uuid,date,integer,boolean)') IS NULL
   OR to_regclass('public.ai_media_credit_ledger') IS NULL THEN
   RAISE EXCEPTION 'SITE_STUDIO_WALLET_DEPENDENCY_MISSING';
 END IF;
END; $$;

CREATE TABLE public.inrcy_site_studio_receipts (
 account_id uuid NOT NULL,
 edit_key uuid NOT NULL,
 actor_id uuid NOT NULL,
 input_hash text NOT NULL CHECK(input_hash ~ '^[0-9a-f]{64}$'),
 cost integer NOT NULL CHECK(cost IN (5,20,200,300,500,800,1000)),
 period_start date NOT NULL,
 included_amount integer NOT NULL CHECK(included_amount>=0),
 purchased_amount integer NOT NULL CHECK(purchased_amount>=0),
 status text NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','completed','released')),
 reserved_at timestamptz NOT NULL DEFAULT now(),
 settled_at timestamptz,
 receipt_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 PRIMARY KEY(account_id,edit_key),
 FOREIGN KEY(account_id,period_start) REFERENCES public.ai_media_credit_periods(account_id,period_start) ON DELETE RESTRICT,
 CHECK(included_amount+purchased_amount=cost),
 CHECK((status='reserved')=(settled_at IS NULL))
);
ALTER TABLE public.inrcy_site_studio_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inrcy_site_studio_receipts FROM PUBLIC,anon,authenticated,service_role;

-- Match getDashboardEditionForAccountId in production. A verified establishment
-- contract outranks the owner's legacy subscription and the account fallback.
-- The caller cannot supply a plan, allowance override or overdraft permission.
CREATE FUNCTION public.inrcy_site_studio_period(p_account_id uuid,p_actor_id uuid)
RETURNS date LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE
 v_contract public.inrcy_account_subscriptions%ROWTYPE;
 v_owner uuid;
 v_plan text;
 v_label text;
 v_edition text;
 v_period date;
BEGIN
 PERFORM public.ai_media_assert_account_actor(p_account_id,p_actor_id);
 SELECT m.auth_user_id INTO v_owner FROM public.inrcy_account_members m
  WHERE m.account_id=p_account_id ORDER BY (m.role='owner') DESC, m.auth_user_id LIMIT 1;
 SELECT a.* INTO v_contract FROM public.inrcy_account_subscriptions a WHERE a.account_id=p_account_id;
 IF FOUND THEN
  IF NOT EXISTS (SELECT 1 FROM public.inrcy_account_members m WHERE m.account_id=p_account_id
                 AND m.auth_user_id=v_contract.auth_user_id AND m.role='owner') THEN
   RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT';
  END IF;
  v_plan:=v_contract.plan::text;
  v_label:=v_contract.app_edition::text;
 ELSE
  SELECT s.plan::text,s.app_edition::text INTO v_plan,v_label FROM public.subscriptions s
   WHERE s.user_id IN (v_owner,p_account_id) ORDER BY (s.user_id=v_owner) DESC LIMIT 1;
 END IF;
 v_plan:=lower(btrim(coalesce(v_plan,'')));
 v_label:=lower(btrim(coalesce(v_label,'')));
 v_edition:=CASE
  WHEN v_plan IN ('basic','basique','inrcy basic','inrcy basique','inrcy-basic','inrcy_basic') THEN 'basic'
  WHEN v_plan IN ('standard','trial','inrcy standard','inrcy-standard','inrcy_standard') THEN 'standard'
  WHEN v_plan IN ('premium','inrcy premium','inrcy-premium','inrcy_premium') THEN 'premium'
  WHEN v_plan IN ('founder','inrcy founder','inrcy-founder','inrcy_founder') THEN 'founder'
  WHEN v_label IN ('premium','standard','founder') THEN v_label
  WHEN v_label='' AND v_plan IN ('starter','accel','speed') THEN 'premium'
  ELSE 'basic' END;
 -- The single approved product reviewer has Founder access only with a
 -- subscription, just as in resolveDashboardEditionForRole.
 IF p_account_id='dc41bc01-bfb1-43b3-9a1f-060def1f893f'::uuid AND (v_plan<>'' OR v_label<>'') THEN
  IF EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_account_id AND p.role='reviewer') THEN
   v_edition:='founder';
  END IF;
 END IF;
 -- v4 calls ai_media_credit_prepare before expiring old media holds. In
 -- particular, do not acquire a separate lock before its first legacy import.
 -- The native pool and account transaction locks cover every subsequent write.
 SELECT q.period_start INTO STRICT v_period
  FROM public.get_ai_media_generation_quota_v4(p_account_id,p_actor_id,v_edition) q
  WHERE q.wallet_ready AND q.account_id=p_account_id AND q.quota_unit='credit';
 RETURN v_period;
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_studio_period(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.inrcy_site_studio_balance(p_account_id uuid,p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_period date; v_balance jsonb;
BEGIN
 v_period:=public.inrcy_site_studio_period(p_account_id,p_actor_id);
 SELECT jsonb_build_object('limit',c.limit_count,'remaining',c.remaining_count,'resetsAt',c.reset_at)
  INTO STRICT v_balance FROM public.ai_media_credit_counter(p_account_id,v_period) c;
 RETURN v_balance;
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_studio_balance(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.inrcy_site_studio_balance(uuid,uuid) TO service_role;

CREATE FUNCTION public.inrcy_site_studio_wallet(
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
    OR p_cost IS NULL OR p_cost NOT IN (5,20,200,300,500,800,1000) THEN
  RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT';
 END IF;
 v_period:=public.inrcy_site_studio_period(p_account_id,p_actor_id);
 SELECT r.* INTO v_receipt FROM public.inrcy_site_studio_receipts r
  WHERE r.account_id=p_account_id AND r.edit_key=p_key FOR UPDATE;
 IF NOT FOUND THEN
  IF p_event<>'reserve' THEN RAISE EXCEPTION 'SITE_EDIT_WINDOW_CONFLICT'; END IF;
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
REVOKE ALL ON FUNCTION public.inrcy_site_studio_wallet(uuid,uuid,uuid,text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.inrcy_site_studio_wallet(uuid,uuid,uuid,text,text,integer) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
