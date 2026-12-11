-- Registrar only: no DNS, publication, WordPress, payment method or existing journal mutation.
BEGIN;
CREATE TABLE site_admin_pilot.site_domain_registrants(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),account_id uuid NOT NULL REFERENCES public.inrcy_accounts(id),actor_id uuid NOT NULL REFERENCES auth.users(id),
 registrant_hash text NOT NULL CHECK(registrant_hash~'^[a-f0-9]{64}$'),registrant_enc text NOT NULL CHECK(octet_length(registrant_enc) BETWEEN 32 AND 32768),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(account_id,registrant_hash),
 CHECK(account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid AND actor_id=account_id)
);
CREATE TABLE site_admin_pilot.site_domain_quotes(
 id uuid PRIMARY KEY,account_id uuid NOT NULL REFERENCES public.inrcy_accounts(id),actor_id uuid NOT NULL REFERENCES auth.users(id),
 site_id uuid NOT NULL REFERENCES site_admin_pilot.site_static_sites(id),launch_id uuid NOT NULL REFERENCES site_admin_pilot.site_static_domain_launches(id),
 domain text NOT NULL CHECK(domain~'^[a-z0-9][a-z0-9-]*\.(fr|com|net|org)$'),idempotency_key uuid NOT NULL,registrant_id uuid NOT NULL REFERENCES site_admin_pilot.site_domain_registrants(id),
 registrant_hash text NOT NULL CHECK(registrant_hash~'^[a-f0-9]{64}$'),policy_hash text NOT NULL CHECK(policy_hash~'^[a-f0-9]{64}$'),
 phase text NOT NULL DEFAULT 'building' CHECK(phase IN('building','quoted','unknown','failed')),version integer NOT NULL DEFAULT 1 CHECK(version>0),
 inflight_step text CHECK(inflight_step IN('cart','assign','contact','item','owner','age')),step_payload_hash text CHECK(step_payload_hash~'^[a-f0-9]{64}$'),done_steps text[] NOT NULL DEFAULT '{}',
 cart_id uuid,contact_id bigint CHECK(contact_id>0),item_id bigint CHECK(item_id>0),quote jsonb,contracts jsonb NOT NULL DEFAULT '[]',
 last_error_code text CHECK(last_error_code~'^SITE_DOMAIN_REGISTRATION_[A-Z_]{1,60}$'),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(account_id,idempotency_key),CHECK(account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid AND actor_id=account_id),
 CHECK(jsonb_typeof(contracts)='array' AND jsonb_array_length(contracts)<=16),CHECK(quote IS NULL OR jsonb_typeof(quote)='object' AND octet_length(quote::text)<=65536),
 CHECK((inflight_step IS NULL)=(step_payload_hash IS NULL)),CHECK(phase<>'quoted' OR quote IS NOT NULL AND inflight_step IS NULL)
);
CREATE TABLE site_admin_pilot.site_domain_orders(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),account_id uuid NOT NULL REFERENCES public.inrcy_accounts(id),actor_id uuid NOT NULL REFERENCES auth.users(id),
 quote_id uuid NOT NULL UNIQUE REFERENCES site_admin_pilot.site_domain_quotes(id),site_id uuid NOT NULL REFERENCES site_admin_pilot.site_static_sites(id),launch_id uuid NOT NULL REFERENCES site_admin_pilot.site_static_domain_launches(id),domain text NOT NULL,
 quote_hash text NOT NULL CHECK(quote_hash~'^[a-f0-9]{64}$'),registrant_hash text NOT NULL CHECK(registrant_hash~'^[a-f0-9]{64}$'),policy_hash text NOT NULL CHECK(policy_hash~'^[a-f0-9]{64}$'),
 phase text NOT NULL DEFAULT 'approved' CHECK(phase IN('approved','checkout_requested','unknown','ordered','registered','cancelled','needs_attention')),
 approval jsonb NOT NULL CHECK(jsonb_typeof(approval)='object'),provider_order_id bigint CHECK(provider_order_id>0),version integer NOT NULL DEFAULT 1 CHECK(version>0),receipt jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),checkout_requested_at timestamptz,
 renewal_state text NOT NULL DEFAULT 'pending' CHECK(renewal_state IN('pending','requested','ready','needs_configuration')),renewal_requested_at timestamptz,renewal_proof jsonb,
 CHECK(account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid AND actor_id=account_id),CHECK(phase<>'registered' OR provider_order_id IS NOT NULL AND receipt IS NOT NULL),
 CHECK(phase NOT IN('approved','cancelled') OR checkout_requested_at IS NULL)
);
CREATE UNIQUE INDEX site_domain_one_entitlement_per_account ON site_admin_pilot.site_domain_orders(account_id) WHERE phase<>'cancelled';
CREATE UNIQUE INDEX site_domain_one_entitlement_per_domain ON site_admin_pilot.site_domain_orders(domain) WHERE phase<>'cancelled';
ALTER TABLE site_admin_pilot.site_domain_registrants ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_admin_pilot.site_domain_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_admin_pilot.site_domain_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON site_admin_pilot.site_domain_registrants,site_admin_pilot.site_domain_quotes,site_admin_pilot.site_domain_orders FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON site_admin_pilot.site_domain_registrants,site_admin_pilot.site_domain_quotes,site_admin_pilot.site_domain_orders TO service_role;

CREATE FUNCTION site_admin_pilot.site_domain_registration_scope(p_account_id uuid,p_actor_id uuid,p_launch_id uuid,p_mutation boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE l site_admin_pilot.site_static_domain_launches%ROWTYPE;s site_admin_pilot.site_static_sites%ROWTYPE;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 SELECT * INTO l FROM site_admin_pilot.site_static_domain_launches WHERE id=p_launch_id AND account_id=p_account_id AND actor_id=p_actor_id;
 IF NOT FOUND OR p_mutation IS NULL THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;
 SELECT * INTO s FROM site_admin_pilot.site_static_sites WHERE id=l.site_id AND account_id=p_account_id AND actor_id=p_actor_id;
 IF NOT FOUND OR l.domain!~'^[a-z0-9][a-z0-9-]*\.(fr|com|net|org)$' OR p_mutation AND (l.mode NOT IN('choose','ai') OR l.phase<>'prepared' OR s.state<>'ready' OR s.current_publication_id IS DISTINCT FROM l.initial_publication_id
  OR NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_static_publications p WHERE p.id=l.initial_publication_id AND p.site_id=s.id AND p.account_id=p_account_id AND p.status='applied' AND p.project_hash=l.project_hash))
 THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE';END IF;
 RETURN jsonb_build_object('siteId',s.id,'launchId',l.id,'domain',l.domain);
END;$$;
CREATE FUNCTION site_admin_pilot.site_domain_registration_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(NEW.account_id,NEW.actor_id);
 IF TG_OP='UPDATE' THEN
  IF TG_TABLE_NAME='site_domain_registrants' THEN IF NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;
  ELSIF TG_TABLE_NAME='site_domain_quotes' THEN IF ((NEW.id,NEW.account_id,NEW.actor_id,NEW.site_id,NEW.launch_id,NEW.domain,NEW.idempotency_key,NEW.registrant_id,NEW.registrant_hash,NEW.policy_hash,NEW.created_at)
   IS DISTINCT FROM (OLD.id,OLD.account_id,OLD.actor_id,OLD.site_id,OLD.launch_id,OLD.domain,OLD.idempotency_key,OLD.registrant_id,OLD.registrant_hash,OLD.policy_hash,OLD.created_at)
   OR OLD.quote IS NOT NULL AND (NEW.quote,NEW.contracts,NEW.cart_id,NEW.contact_id,NEW.item_id) IS DISTINCT FROM (OLD.quote,OLD.contracts,OLD.cart_id,OLD.contact_id,OLD.item_id)) THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;
  ELSIF TG_TABLE_NAME='site_domain_orders' THEN IF ((NEW.id,NEW.account_id,NEW.actor_id,NEW.quote_id,NEW.site_id,NEW.launch_id,NEW.domain,NEW.quote_hash,NEW.registrant_hash,NEW.policy_hash,NEW.approval,NEW.created_at)
   IS DISTINCT FROM (OLD.id,OLD.account_id,OLD.actor_id,OLD.quote_id,OLD.site_id,OLD.launch_id,OLD.domain,OLD.quote_hash,OLD.registrant_hash,OLD.policy_hash,OLD.approval,OLD.created_at)
   OR OLD.checkout_requested_at IS NOT NULL AND NEW.checkout_requested_at IS DISTINCT FROM OLD.checkout_requested_at OR OLD.provider_order_id IS NOT NULL AND NEW.provider_order_id IS DISTINCT FROM OLD.provider_order_id
   OR OLD.renewal_requested_at IS NOT NULL AND NEW.renewal_requested_at IS DISTINCT FROM OLD.renewal_requested_at
   OR OLD.phase='registered' AND (NEW.phase,NEW.receipt) IS DISTINCT FROM (OLD.phase,OLD.receipt)) THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;END IF;
 END IF;RETURN NEW;
END;$$;
CREATE TRIGGER domain_registrant_guard BEFORE INSERT OR UPDATE ON site_admin_pilot.site_domain_registrants FOR EACH ROW EXECUTE FUNCTION site_admin_pilot.site_domain_registration_guard();
CREATE TRIGGER domain_quote_guard BEFORE INSERT OR UPDATE ON site_admin_pilot.site_domain_quotes FOR EACH ROW EXECUTE FUNCTION site_admin_pilot.site_domain_registration_guard();
CREATE TRIGGER domain_order_guard BEFORE INSERT OR UPDATE ON site_admin_pilot.site_domain_orders FOR EACH ROW EXECUTE FUNCTION site_admin_pilot.site_domain_registration_guard();

CREATE FUNCTION site_admin_pilot.site_domain_registration_state(p_account_id uuid,p_actor_id uuid,p_launch_id uuid,p_quote_id uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE q site_admin_pilot.site_domain_quotes%ROWTYPE;o site_admin_pilot.site_domain_orders%ROWTYPE;r site_admin_pilot.site_domain_registrants%ROWTYPE;
BEGIN
 PERFORM site_admin_pilot.site_domain_registration_scope(p_account_id,p_actor_id,p_launch_id,false);
 SELECT * INTO q FROM site_admin_pilot.site_domain_quotes WHERE account_id=p_account_id AND launch_id=p_launch_id AND (p_quote_id IS NULL OR id=p_quote_id) ORDER BY created_at DESC,id DESC LIMIT 1;
 IF p_quote_id IS NOT NULL AND q.id IS NULL THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;
 SELECT * INTO o FROM site_admin_pilot.site_domain_orders WHERE account_id=p_account_id AND launch_id=p_launch_id ORDER BY created_at DESC,id DESC LIMIT 1;
 IF o.id IS NOT NULL AND p_quote_id IS NULL AND o.phase<>'cancelled' THEN SELECT * INTO q FROM site_admin_pilot.site_domain_quotes WHERE id=o.quote_id;END IF;
 IF o.phase='cancelled' AND o.quote_id IS DISTINCT FROM q.id THEN o:=NULL;END IF;
 IF q.id IS NOT NULL THEN SELECT * INTO r FROM site_admin_pilot.site_domain_registrants WHERE id=q.registrant_id AND account_id=p_account_id;END IF;
 RETURN jsonb_build_object('quote',CASE WHEN q.id IS NULL THEN NULL ELSE to_jsonb(q)||jsonb_build_object('registrant_enc',r.registrant_enc) END,'order',CASE WHEN o.id IS NULL THEN NULL ELSE to_jsonb(o) END);
END;$$;
CREATE FUNCTION site_admin_pilot.site_domain_quote_begin(p_account_id uuid,p_actor_id uuid,p_id uuid,p_key uuid,p_launch_id uuid,p_registrant_hash text,p_registrant_enc text,p_policy_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE context jsonb;q site_admin_pilot.site_domain_quotes%ROWTYPE;r uuid;
BEGIN
 context:=site_admin_pilot.site_domain_registration_scope(p_account_id,p_actor_id,p_launch_id,true);
 PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
 SELECT * INTO q FROM site_admin_pilot.site_domain_quotes WHERE account_id=p_account_id AND idempotency_key=p_key FOR UPDATE;
 IF FOUND THEN IF (q.launch_id,q.registrant_hash,q.policy_hash) IS DISTINCT FROM (p_launch_id,p_registrant_hash,p_policy_hash) THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;
 ELSE
  IF EXISTS(SELECT 1 FROM site_admin_pilot.site_domain_orders WHERE account_id=p_account_id AND phase<>'cancelled') THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;
  INSERT INTO site_admin_pilot.site_domain_registrants(account_id,actor_id,registrant_hash,registrant_enc) VALUES(p_account_id,p_actor_id,p_registrant_hash,p_registrant_enc) ON CONFLICT(account_id,registrant_hash) DO NOTHING;
  SELECT id INTO r FROM site_admin_pilot.site_domain_registrants WHERE account_id=p_account_id AND registrant_hash=p_registrant_hash;
  INSERT INTO site_admin_pilot.site_domain_quotes(id,account_id,actor_id,site_id,launch_id,domain,idempotency_key,registrant_id,registrant_hash,policy_hash)
   VALUES(p_id,p_account_id,p_actor_id,(context->>'siteId')::uuid,p_launch_id,context->>'domain',p_key,r,p_registrant_hash,p_policy_hash) RETURNING * INTO q;
 END IF;
 RETURN site_admin_pilot.site_domain_registration_state(p_account_id,p_actor_id,p_launch_id,q.id);
END;$$;
CREATE FUNCTION site_admin_pilot.site_domain_quote_step(p_account_id uuid,p_actor_id uuid,p_id uuid,p_version integer,p_step text,p_payload_hash text,p_result jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE q site_admin_pilot.site_domain_quotes%ROWTYPE;steps text[]:=ARRAY['cart','assign','contact','item','owner','age'];
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);SELECT * INTO q FROM site_admin_pilot.site_domain_quotes WHERE id=p_id AND account_id=p_account_id AND actor_id=p_actor_id FOR UPDATE;
 IF NOT FOUND OR q.version IS DISTINCT FROM p_version OR q.phase<>'building' OR p_step IS DISTINCT FROM steps[coalesce(array_length(q.done_steps,1),0)+1] OR p_payload_hash IS NULL OR p_payload_hash!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;
 IF p_result IS NULL THEN
  PERFORM site_admin_pilot.site_domain_registration_scope(p_account_id,p_actor_id,q.launch_id,true);
  IF q.inflight_step IS NOT NULL THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;
  UPDATE site_admin_pilot.site_domain_quotes SET inflight_step=p_step,step_payload_hash=p_payload_hash,version=version+1,updated_at=clock_timestamp() WHERE id=q.id RETURNING * INTO q;
 ELSE
  IF q.inflight_step IS DISTINCT FROM p_step OR q.step_payload_hash IS DISTINCT FROM p_payload_hash OR jsonb_typeof(p_result)<>'object' THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;
  IF p_step='cart' AND (p_result->>'cartId') IS NULL OR p_step IN('contact','item') AND coalesce((p_result->>'id')::bigint,0)<1 THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_INVALID_REQUEST';END IF;
  UPDATE site_admin_pilot.site_domain_quotes SET cart_id=CASE WHEN p_step='cart' THEN (p_result->>'cartId')::uuid ELSE cart_id END,contact_id=CASE WHEN p_step='contact' THEN (p_result->>'id')::bigint ELSE contact_id END,item_id=CASE WHEN p_step='item' THEN (p_result->>'id')::bigint ELSE item_id END,
   done_steps=array_append(done_steps,p_step),inflight_step=NULL,step_payload_hash=NULL,version=version+1,updated_at=clock_timestamp() WHERE id=q.id RETURNING * INTO q;
 END IF;
 RETURN site_admin_pilot.site_domain_registration_state(p_account_id,p_actor_id,q.launch_id,q.id);
END;$$;
CREATE FUNCTION site_admin_pilot.site_domain_quote_complete(p_account_id uuid,p_actor_id uuid,p_id uuid,p_version integer,p_quote jsonb,p_contracts jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE q site_admin_pilot.site_domain_quotes%ROWTYPE;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);SELECT * INTO q FROM site_admin_pilot.site_domain_quotes WHERE id=p_id AND account_id=p_account_id AND actor_id=p_actor_id FOR UPDATE;
 IF NOT FOUND OR q.version IS DISTINCT FROM p_version OR q.phase<>'building' OR q.inflight_step IS NOT NULL OR q.done_steps IS DISTINCT FROM ARRAY['cart','assign','contact','item','owner','age']::text[]
  OR (p_quote->>'id',p_quote->>'accountId',p_quote->>'launchId',p_quote->>'domain',p_quote->>'cartId',p_quote->>'registrantHash') IS DISTINCT FROM (q.id::text,q.account_id::text,q.launch_id::text,q.domain,q.cart_id::text,q.registrant_hash)
  OR coalesce((p_quote->>'itemId')::bigint,0)<>q.item_id OR p_quote->>'duration' IS DISTINCT FROM 'P1Y' OR p_quote->>'currency' IS DISTINCT FROM 'EUR' OR p_quote->>'pricingMode' NOT IN('default','create-default')
  OR p_quote->>'policyVersion' IS DISTINCT FROM '2' OR ((p_quote->>'registrationExclTaxCents')::integer BETWEEN 0 AND 3000) IS NOT TRUE OR ((p_quote->>'renewalExclTaxCents')::integer BETWEEN 0 AND 3000) IS NOT TRUE
  OR coalesce(p_quote->>'quoteHash','')!~'^[a-f0-9]{64}$' OR coalesce(p_quote->>'contractsHash','')!~'^[a-f0-9]{64}$' OR (p_quote->>'expiresAt')::timestamptz<=clock_timestamp()
  OR (p_quote->>'expiresAt')::timestamptz>clock_timestamp()+interval '15 minutes' OR jsonb_typeof(p_contracts) IS DISTINCT FROM 'array' OR jsonb_array_length(p_contracts) NOT BETWEEN 1 AND 16
 THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_INVALID_REQUEST';END IF;
 UPDATE site_admin_pilot.site_domain_quotes SET phase='quoted',quote=p_quote,contracts=p_contracts,version=version+1,updated_at=clock_timestamp() WHERE id=q.id;
 RETURN site_admin_pilot.site_domain_registration_state(p_account_id,p_actor_id,q.launch_id,q.id);
END;$$;
CREATE FUNCTION site_admin_pilot.site_domain_order_approve(p_account_id uuid,p_actor_id uuid,p_quote_id uuid,p_approval jsonb,p_max_purchase integer,p_max_renewal integer) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE q site_admin_pilot.site_domain_quotes%ROWTYPE;o site_admin_pilot.site_domain_orders%ROWTYPE;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
 SELECT * INTO q FROM site_admin_pilot.site_domain_quotes WHERE id=p_quote_id AND account_id=p_account_id AND actor_id=p_actor_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;
 SELECT * INTO o FROM site_admin_pilot.site_domain_orders WHERE quote_id=q.id;
 IF FOUND THEN IF o.approval IS DISTINCT FROM p_approval THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;RETURN site_admin_pilot.site_domain_registration_state(p_account_id,p_actor_id,q.launch_id,q.id);END IF;
 PERFORM site_admin_pilot.site_domain_registration_scope(p_account_id,p_actor_id,q.launch_id,true);
 IF q.phase<>'quoted' OR (p_max_purchase BETWEEN 1 AND 3000) IS NOT TRUE OR (p_max_renewal BETWEEN 1 AND 3000) IS NOT TRUE OR (q.quote->>'expiresAt')::timestamptz<=clock_timestamp()
  OR (q.quote->>'registrationExclTaxCents')::integer>p_max_purchase OR (q.quote->>'renewalExclTaxCents')::integer>p_max_renewal
  OR (p_approval->>'quoteHash',p_approval->>'registrantHash',p_approval->>'policyHash',p_approval->>'contractsHash') IS DISTINCT FROM (q.quote->>'quoteHash',q.registrant_hash,q.policy_hash,q.quote->>'contractsHash')
  OR p_approval->'contractsAccepted' IS DISTINCT FROM 'true'::jsonb OR p_approval->'waiveRetractationPeriod' IS DISTINCT FROM 'true'::jsonb OR p_approval->'holderConfirmed' IS DISTINCT FROM 'true'::jsonb
 THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE';END IF;
 INSERT INTO site_admin_pilot.site_domain_orders(account_id,actor_id,quote_id,site_id,launch_id,domain,quote_hash,registrant_hash,policy_hash,approval)
 VALUES(p_account_id,p_actor_id,q.id,q.site_id,q.launch_id,q.domain,q.quote->>'quoteHash',q.registrant_hash,q.policy_hash,p_approval);
 RETURN site_admin_pilot.site_domain_registration_state(p_account_id,p_actor_id,q.launch_id,q.id);
END;$$;
CREATE FUNCTION site_admin_pilot.site_domain_order_mark_checkout(p_account_id uuid,p_actor_id uuid,p_id uuid,p_version integer) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE o site_admin_pilot.site_domain_orders%ROWTYPE;q site_admin_pilot.site_domain_quotes%ROWTYPE;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
 SELECT * INTO o FROM site_admin_pilot.site_domain_orders WHERE id=p_id AND account_id=p_account_id AND actor_id=p_actor_id FOR UPDATE;
 IF NOT FOUND OR o.version IS DISTINCT FROM p_version OR o.phase<>'approved' OR o.checkout_requested_at IS NOT NULL THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;
 PERFORM site_admin_pilot.site_domain_registration_scope(p_account_id,p_actor_id,o.launch_id,true);
 SELECT * INTO q FROM site_admin_pilot.site_domain_quotes WHERE id=o.quote_id;
 IF (q.quote->>'expiresAt')::timestamptz<=clock_timestamp() THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE';END IF;
 UPDATE site_admin_pilot.site_domain_orders SET phase='checkout_requested',checkout_requested_at=clock_timestamp(),updated_at=clock_timestamp(),version=version+1 WHERE id=o.id;
 RETURN site_admin_pilot.site_domain_registration_state(p_account_id,p_actor_id,o.launch_id,o.quote_id);
END;$$;
CREATE FUNCTION site_admin_pilot.site_domain_order_observe(p_account_id uuid,p_actor_id uuid,p_id uuid,p_version integer,p_phase text,p_order_id bigint,p_receipt jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE o site_admin_pilot.site_domain_orders%ROWTYPE;q site_admin_pilot.site_domain_quotes%ROWTYPE;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);SELECT * INTO o FROM site_admin_pilot.site_domain_orders WHERE id=p_id AND account_id=p_account_id AND actor_id=p_actor_id FOR UPDATE;
 IF NOT FOUND OR o.version IS DISTINCT FROM p_version OR o.phase NOT IN('checkout_requested','unknown','ordered') OR p_phase IS NULL OR p_phase NOT IN('unknown','ordered','registered','needs_attention')
  OR p_order_id IS NOT NULL AND p_order_id<1 OR o.provider_order_id IS NOT NULL AND p_order_id IS DISTINCT FROM o.provider_order_id OR p_phase IN('ordered','registered') AND p_order_id IS NULL THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;
 SELECT * INTO q FROM site_admin_pilot.site_domain_quotes WHERE id=o.quote_id;
 IF p_phase='registered' AND (p_receipt IS NULL OR (p_receipt->>'domain',p_receipt->>'orderStatus') IS DISTINCT FROM (o.domain,'delivered')
  OR (p_receipt->>'orderId')::bigint IS DISTINCT FROM p_order_id OR (p_receipt->>'contactId')::bigint IS DISTINCT FROM q.contact_id
  OR coalesce(p_receipt->>'proofHash','')!~'^[a-f0-9]{64}$' OR ((p_receipt->>'observedAt')::timestamptz BETWEEN clock_timestamp()-interval '3 minutes' AND clock_timestamp()+interval '5 seconds') IS NOT TRUE
  OR (p_receipt->>'registrationExclTaxCents') IS DISTINCT FROM (q.quote->>'registrationExclTaxCents') OR (p_receipt->>'renewalQuotedExclTaxCents') IS DISTINCT FROM (q.quote->>'renewalExclTaxCents')) THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_INVALID_REQUEST';END IF;
 UPDATE site_admin_pilot.site_domain_orders SET phase=p_phase,provider_order_id=p_order_id,receipt=p_receipt,version=version+1,updated_at=clock_timestamp() WHERE id=o.id;
 RETURN site_admin_pilot.site_domain_registration_state(p_account_id,p_actor_id,o.launch_id,o.quote_id);
END;$$;
CREATE FUNCTION site_admin_pilot.site_domain_order_cancel(p_account_id uuid,p_actor_id uuid,p_id uuid,p_version integer) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE o site_admin_pilot.site_domain_orders%ROWTYPE;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);SELECT * INTO o FROM site_admin_pilot.site_domain_orders WHERE id=p_id AND account_id=p_account_id AND actor_id=p_actor_id FOR UPDATE;
 IF NOT FOUND OR o.phase<>'approved' OR o.version IS DISTINCT FROM p_version OR o.checkout_requested_at IS NOT NULL THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;
 UPDATE site_admin_pilot.site_domain_orders SET phase='cancelled',version=version+1,updated_at=clock_timestamp() WHERE id=o.id;
 RETURN site_admin_pilot.site_domain_registration_state(p_account_id,p_actor_id,o.launch_id,o.quote_id);
END;$$;
CREATE FUNCTION site_admin_pilot.site_domain_order_manual_renew_mark(p_account_id uuid,p_actor_id uuid,p_id uuid,p_version integer) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE o site_admin_pilot.site_domain_orders%ROWTYPE;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);SELECT * INTO o FROM site_admin_pilot.site_domain_orders WHERE id=p_id AND account_id=p_account_id AND actor_id=p_actor_id FOR UPDATE;
 IF NOT FOUND OR o.version IS DISTINCT FROM p_version OR o.phase<>'registered' OR o.renewal_requested_at IS NOT NULL OR o.renewal_state<>'pending' THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';END IF;
 UPDATE site_admin_pilot.site_domain_orders SET renewal_state='requested',renewal_requested_at=clock_timestamp(),updated_at=clock_timestamp(),version=version+1 WHERE id=o.id;
 RETURN site_admin_pilot.site_domain_registration_state(p_account_id,p_actor_id,o.launch_id,o.quote_id);
END;$$;
CREATE FUNCTION site_admin_pilot.site_domain_order_manual_renew_observe(p_account_id uuid,p_actor_id uuid,p_id uuid,p_version integer,p_proof jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE o site_admin_pilot.site_domain_orders%ROWTYPE;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);SELECT * INTO o FROM site_admin_pilot.site_domain_orders WHERE id=p_id AND account_id=p_account_id AND actor_id=p_actor_id FOR UPDATE;
 IF NOT FOUND OR o.version IS DISTINCT FROM p_version OR o.phase<>'registered' OR p_proof->>'domain' IS DISTINCT FROM o.domain OR (p_proof->>'serviceId')::bigint IS NULL
  OR p_proof->'automatic' IS DISTINCT FROM 'false'::jsonb OR p_proof->'manualPayment' IS DISTINCT FROM 'true'::jsonb OR p_proof->'forced' IS DISTINCT FROM 'false'::jsonb OR p_proof->'deleteAtExpiration' IS DISTINCT FROM 'false'::jsonb
  OR p_proof->>'renewalState' IS DISTINCT FROM 'manual_renew' OR ((p_proof->>'observedAt')::timestamptz BETWEEN clock_timestamp()-interval '3 minutes' AND clock_timestamp()+interval '5 seconds') IS NOT TRUE
  OR coalesce(p_proof->>'proofHash','')!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_INVALID_REQUEST';END IF;
 UPDATE site_admin_pilot.site_domain_orders SET renewal_state='ready',renewal_proof=p_proof,updated_at=clock_timestamp(),version=version+1 WHERE id=o.id;
 RETURN site_admin_pilot.site_domain_registration_state(p_account_id,p_actor_id,o.launch_id,o.quote_id);
END;$$;
CREATE FUNCTION site_admin_pilot.site_domain_order_recovery_list(p_account_id uuid,p_actor_id uuid,p_limit integer DEFAULT 4) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 4 THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_INVALID_REQUEST';END IF;
 RETURN coalesce((SELECT jsonb_agg(x) FROM(SELECT id,launch_id FROM site_admin_pilot.site_domain_orders WHERE account_id=p_account_id AND actor_id=p_actor_id AND (phase IN('approved','checkout_requested','unknown','ordered') OR phase='registered' AND renewal_state<>'ready') ORDER BY created_at,id LIMIT p_limit)x),'[]'::jsonb);
END;$$;
DO $$DECLARE f record;BEGIN FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='site_admin_pilot' AND p.proname IN('site_domain_registration_scope','site_domain_registration_guard','site_domain_registration_state','site_domain_quote_begin','site_domain_quote_step','site_domain_quote_complete','site_domain_order_approve','site_domain_order_mark_checkout','site_domain_order_observe','site_domain_order_cancel','site_domain_order_manual_renew_mark','site_domain_order_manual_renew_observe','site_domain_order_recovery_list') LOOP
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f.signature);EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f.signature);END LOOP;END;$$;
COMMIT;
