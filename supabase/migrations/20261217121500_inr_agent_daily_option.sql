BEGIN;

CREATE TABLE public.inrcy_subscription_option_reservations (
  subscription_id text PRIMARY KEY CHECK(subscription_id ~ '^sub_[A-Za-z0-9]+$'),
  account_id uuid NOT NULL REFERENCES public.inrcy_accounts(id),
  kind text NOT NULL CHECK(kind IN ('site_pages','agent_daily3','plan_change')),
  quote_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  request_path text, request_key text, request_started_at timestamptz
);
ALTER TABLE public.inrcy_subscription_option_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inrcy_subscription_option_reservations FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE public.inrcy_inr_agent_daily_options (
  account_id uuid PRIMARY KEY REFERENCES public.inrcy_accounts(id),
  phase text NOT NULL DEFAULT 'idle' CHECK(phase IN ('idle','quoted','applying')),
  quote_id uuid, quote jsonb CHECK(quote IS NULL OR jsonb_typeof(quote)='object'),
  owner_id uuid, subscription_id text, customer_id text, subscription_item_id text, price_id text, last_invoice_id text,
  state text NOT NULL DEFAULT 'inactive' CHECK(state IN ('inactive','active','canceling')),
  paid_until timestamptz, observed_at timestamptz, blocked_invoice_id text,
  CHECK((phase='idle')=(quote_id IS NULL AND quote IS NULL)),
  CHECK((quote_id IS NULL)=(quote IS NULL)),
  CHECK(state='inactive' OR coalesce((owner_id IS NOT NULL AND subscription_id ~ '^sub_[A-Za-z0-9]+$'
    AND customer_id ~ '^cus_[A-Za-z0-9]+$' AND subscription_item_id ~ '^si_[A-Za-z0-9]+$'
    AND price_id ~ '^price_[A-Za-z0-9]+$' AND last_invoice_id ~ '^in_[A-Za-z0-9]+$' AND paid_until IS NOT NULL),false))
);
ALTER TABLE public.inrcy_inr_agent_daily_options ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inrcy_inr_agent_daily_options FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.inrcy_inr_agent_daily_options TO service_role;
GRANT INSERT(account_id) ON public.inrcy_inr_agent_daily_options TO service_role;
GRANT UPDATE(phase,quote_id,quote) ON public.inrcy_inr_agent_daily_options TO service_role;

-- Persist one modification across all option types, including lost Stripe responses.
CREATE FUNCTION public.inrcy_subscription_option_reservation_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_owner uuid; v_kind text := CASE WHEN TG_TABLE_NAME='inrcy_site_page_options' THEN 'site_pages' ELSE 'agent_daily3' END;
BEGIN
  IF NEW.phase='applying' AND OLD.phase='quoted' THEN
    PERFORM 1 FROM public.inrcy_accounts WHERE id=NEW.account_id FOR UPDATE;
    SELECT auth_user_id INTO STRICT v_owner FROM public.inrcy_account_members WHERE account_id=NEW.account_id AND role='owner' FOR KEY SHARE;
    IF v_owner::text IS DISTINCT FROM NEW.quote->>'actor'
      OR public.inrcy_site_page_contract_owned(NEW.account_id,v_owner,NEW.quote->>'subscription') IS DISTINCT FROM true
      THEN RAISE EXCEPTION 'SUBSCRIPTION_OPTION_CHANGED'; END IF;
    INSERT INTO public.inrcy_subscription_option_reservations(subscription_id,account_id,kind,quote_id)
      VALUES(NEW.quote->>'subscription',NEW.account_id,v_kind,NEW.quote_id) ON CONFLICT DO NOTHING;
    IF NOT EXISTS(SELECT 1 FROM public.inrcy_subscription_option_reservations WHERE subscription_id=NEW.quote->>'subscription'
      AND account_id=NEW.account_id AND kind=v_kind AND quote_id=NEW.quote_id) THEN RAISE EXCEPTION 'SUBSCRIPTION_OPTION_BUSY'; END IF;
  ELSIF OLD.phase='applying' AND NEW.phase='applying' AND (NEW.quote_id IS DISTINCT FROM OLD.quote_id
    OR NEW.quote-'invoiceId' IS DISTINCT FROM OLD.quote-'invoiceId'
    OR (OLD.quote ? 'invoiceId' AND NEW.quote->>'invoiceId' IS DISTINCT FROM OLD.quote->>'invoiceId')
    OR (NEW.quote ? 'invoiceId' AND coalesce(NEW.quote->>'invoiceId' !~ '^in_[A-Za-z0-9]+$',true))) THEN RAISE EXCEPTION 'SUBSCRIPTION_OPTION_CHANGED';
  ELSIF OLD.phase='applying' AND NEW.phase<>'applying' THEN
    DELETE FROM public.inrcy_subscription_option_reservations WHERE account_id=OLD.account_id AND kind=v_kind AND quote_id=OLD.quote_id;
  END IF;
  RETURN NEW;
END;$$;
REVOKE ALL ON FUNCTION public.inrcy_subscription_option_reservation_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER inrcy_site_page_shared_reservation BEFORE UPDATE OF phase,quote_id,quote ON public.inrcy_site_page_options
  FOR EACH ROW EXECUTE FUNCTION public.inrcy_subscription_option_reservation_guard();
CREATE TRIGGER inrcy_agent_daily_shared_reservation BEFORE UPDATE OF phase,quote_id,quote ON public.inrcy_inr_agent_daily_options
  FOR EACH ROW EXECUTE FUNCTION public.inrcy_subscription_option_reservation_guard();
INSERT INTO public.inrcy_subscription_option_reservations(subscription_id,account_id,kind,quote_id)
  SELECT quote->>'subscription',account_id,'site_pages',quote_id FROM public.inrcy_site_page_options WHERE phase='applying';

CREATE FUNCTION public.inrcy_subscription_option_busy(p_subscription_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.inrcy_subscription_option_reservations WHERE subscription_id=p_subscription_id)
$$;
REVOKE ALL ON FUNCTION public.inrcy_subscription_option_busy(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_subscription_option_busy(text) TO service_role;

CREATE FUNCTION public.inrcy_claim_plan_change(p_owner_id uuid,p_subscription_id text,p_quote_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_account uuid;
BEGIN
  SELECT account_id INTO STRICT v_account FROM public.inrcy_account_members WHERE auth_user_id=p_owner_id AND role='owner' AND is_default;
  PERFORM 1 FROM public.inrcy_accounts WHERE id=v_account FOR UPDATE;
  IF public.inrcy_site_page_contract_owned(v_account,p_owner_id,p_subscription_id) IS DISTINCT FROM true
    OR (SELECT count(*)<>1 FROM public.inrcy_account_members WHERE account_id=v_account AND role='owner') THEN RAISE EXCEPTION 'SUBSCRIPTION_OPTION_CHANGED'; END IF;
  INSERT INTO public.inrcy_subscription_option_reservations(subscription_id,account_id,kind,quote_id)
    VALUES(p_subscription_id,v_account,'plan_change',p_quote_id) ON CONFLICT DO NOTHING;
  RETURN EXISTS(SELECT 1 FROM public.inrcy_subscription_option_reservations WHERE subscription_id=p_subscription_id
    AND account_id=v_account AND kind='plan_change' AND quote_id=p_quote_id);
END;$$;
CREATE FUNCTION public.inrcy_release_plan_change(p_owner_id uuid,p_subscription_id text,p_quote_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  DELETE FROM public.inrcy_subscription_option_reservations r WHERE r.subscription_id=p_subscription_id AND r.kind='plan_change' AND r.quote_id=p_quote_id
    AND EXISTS(SELECT 1 FROM public.inrcy_account_members m WHERE m.account_id=r.account_id AND m.auth_user_id=p_owner_id AND m.role='owner');
  RETURN FOUND;
END;$$;
REVOKE ALL ON FUNCTION public.inrcy_claim_plan_change(uuid,text,uuid),public.inrcy_release_plan_change(uuid,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_claim_plan_change(uuid,text,uuid),public.inrcy_release_plan_change(uuid,text,uuid) TO service_role;

CREATE FUNCTION public.inrcy_record_plan_change_request(p_owner_id uuid,p_subscription_id text,p_quote_id uuid,p_path text,p_key text,p_started_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_path !~ '^/(subscriptions/sub_[A-Za-z0-9]+|subscription_schedules(/sub_sched_[A-Za-z0-9]+(/release)?)?)$'
    OR p_key IS NULL OR length(p_key)>255 OR p_started_at IS NULL THEN RAISE EXCEPTION 'SUBSCRIPTION_OPTION_CHANGED'; END IF;
  UPDATE public.inrcy_subscription_option_reservations r SET request_path=p_path,request_key=p_key,request_started_at=p_started_at
    WHERE r.subscription_id=p_subscription_id AND r.kind='plan_change' AND r.quote_id=p_quote_id
      AND EXISTS(SELECT 1 FROM public.inrcy_account_members m WHERE m.account_id=r.account_id AND m.auth_user_id=p_owner_id AND m.role='owner');
  RETURN FOUND;
END;$$;
CREATE FUNCTION public.inrcy_read_plan_change_reservation(p_owner_id uuid,p_subscription_id text)
RETURNS TABLE(quote_id uuid,request_path text,request_key text,request_started_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT r.quote_id,r.request_path,r.request_key,r.request_started_at FROM public.inrcy_subscription_option_reservations r
    WHERE r.subscription_id=p_subscription_id AND r.kind='plan_change'
      AND EXISTS(SELECT 1 FROM public.inrcy_account_members m WHERE m.account_id=r.account_id AND m.auth_user_id=p_owner_id AND m.role='owner')
      AND public.inrcy_site_page_contract_owned(r.account_id,p_owner_id,p_subscription_id)
$$;
REVOKE ALL ON FUNCTION public.inrcy_record_plan_change_request(uuid,text,uuid,text,text,timestamptz),public.inrcy_read_plan_change_reservation(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_record_plan_change_request(uuid,text,uuid,text,text,timestamptz),public.inrcy_read_plan_change_reservation(uuid,text) TO service_role;

CREATE FUNCTION public.inrcy_inr_agent_daily_contract_eligible(p_account_id uuid,p_owner_id uuid,p_subscription_id text,p_customer_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT (SELECT count(*)=1 AND coalesce(bool_and(m.auth_user_id=p_owner_id),false) FROM public.inrcy_account_members m WHERE m.account_id=p_account_id AND m.role='owner')
  AND public.inrcy_site_page_contract_owned(p_account_id,p_owner_id,p_subscription_id) AND (
    EXISTS(SELECT 1 FROM public.inrcy_account_subscriptions a WHERE a.account_id=p_account_id AND a.auth_user_id=p_owner_id
      AND a.stripe_subscription_id=p_subscription_id AND a.stripe_customer_id=p_customer_id AND a.plan::text='Premium' AND a.status='active'
      AND coalesce(a.billing_provider,'stripe') NOT IN ('app_store','play_store','google_play'))
    OR (NOT EXISTS(SELECT 1 FROM public.inrcy_account_subscriptions a WHERE a.account_id=p_account_id)
      AND EXISTS(SELECT 1 FROM public.subscriptions s JOIN public.inrcy_account_members m ON m.auth_user_id=s.user_id
        AND m.account_id=p_account_id AND m.role='owner' AND m.is_default
        WHERE s.user_id=p_owner_id AND s.stripe_subscription_id=p_subscription_id AND s.stripe_customer_id=p_customer_id
          AND s.plan::text='Premium' AND s.status='active' AND coalesce(s.billing_provider,'stripe') NOT IN ('app_store','play_store','google_play')))
  )
$$;
REVOKE ALL ON FUNCTION public.inrcy_inr_agent_daily_contract_eligible(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_inr_agent_daily_contract_eligible(uuid,uuid,text,text) TO service_role;

CREATE FUNCTION public.inrcy_inr_agent_daily_option_rights(p_account_id uuid)
RETURNS TABLE(can_use_three_daily boolean, valid_until timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce(bool_or(o.state IN ('active','canceling') AND o.paid_until>now() AND o.blocked_invoice_id IS DISTINCT FROM o.last_invoice_id
    AND public.inrcy_inr_agent_daily_contract_eligible(o.account_id,o.owner_id,o.subscription_id,o.customer_id)),false),
    max(o.paid_until) FILTER(WHERE o.state IN ('active','canceling') AND o.paid_until>now() AND o.blocked_invoice_id IS DISTINCT FROM o.last_invoice_id
      AND public.inrcy_inr_agent_daily_contract_eligible(o.account_id,o.owner_id,o.subscription_id,o.customer_id))
  FROM public.inrcy_inr_agent_daily_options o WHERE o.account_id=p_account_id
$$;
REVOKE ALL ON FUNCTION public.inrcy_inr_agent_daily_option_rights(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_inr_agent_daily_option_rights(uuid) TO service_role;

-- Only verified webhooks call this writer. Browser confirmation updates quote fields only.
CREATE FUNCTION public.inrcy_sync_inr_agent_daily_option(p_account_id uuid,p_owner_id uuid,p_subscription_id text,p_customer_id text,
  p_item_id text,p_price_id text,p_invoice_id text,p_paid_until timestamptz,p_state text,p_observed_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF public.inrcy_site_page_contract_owned(p_account_id,p_owner_id,p_subscription_id) IS DISTINCT FROM true
    OR (SELECT count(*)<>1 OR NOT coalesce(bool_and(m.auth_user_id=p_owner_id),false) FROM public.inrcy_account_members m WHERE m.account_id=p_account_id AND m.role='owner')
    OR p_state NOT IN ('inactive','active','canceling') OR p_observed_at IS NULL THEN RAISE EXCEPTION 'DAILY_OPTION_IDENTITY_CONFLICT'; END IF;
  IF p_state<>'inactive' AND public.inrcy_inr_agent_daily_contract_eligible(p_account_id,p_owner_id,p_subscription_id,p_customer_id) IS DISTINCT FROM true
    THEN RAISE EXCEPTION 'DAILY_OPTION_PREMIUM_REQUIRED'; END IF;
  INSERT INTO public.inrcy_inr_agent_daily_options(account_id) VALUES(p_account_id) ON CONFLICT DO NOTHING;
  UPDATE public.inrcy_inr_agent_daily_options SET owner_id=p_owner_id,subscription_id=p_subscription_id,customer_id=p_customer_id,
    subscription_item_id=p_item_id,price_id=p_price_id,last_invoice_id=p_invoice_id,paid_until=p_paid_until,
    state=CASE WHEN blocked_invoice_id=p_invoice_id THEN 'inactive' ELSE p_state END,observed_at=p_observed_at
    WHERE account_id=p_account_id AND (observed_at IS NULL OR observed_at<p_observed_at);
  RETURN FOUND;
END;$$;
REVOKE ALL ON FUNCTION public.inrcy_sync_inr_agent_daily_option(uuid,uuid,text,text,text,text,text,timestamptz,text,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_sync_inr_agent_daily_option(uuid,uuid,text,text,text,text,text,timestamptz,text,timestamptz) TO service_role;

CREATE FUNCTION public.inrcy_block_inr_agent_daily_option(p_subscription_id text,p_customer_id text,p_invoice_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.inrcy_inr_agent_daily_options SET blocked_invoice_id=p_invoice_id,state='inactive'
    WHERE subscription_id=p_subscription_id AND customer_id=p_customer_id AND last_invoice_id=p_invoice_id;
  RETURN FOUND;
END;$$;
REVOKE ALL ON FUNCTION public.inrcy_block_inr_agent_daily_option(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_block_inr_agent_daily_option(text,text,text) TO service_role;
COMMIT;
