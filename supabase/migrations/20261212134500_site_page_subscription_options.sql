BEGIN;

-- Only server-side billing code may quote, reserve or settle an option.
CREATE TABLE public.inrcy_site_page_options (
  account_id uuid PRIMARY KEY REFERENCES public.inrcy_accounts(id),
  legacy_pages smallint NOT NULL DEFAULT 4 CHECK (legacy_pages BETWEEN 4 AND 8),
  quote_id uuid,
  quote jsonb CHECK (quote IS NULL OR jsonb_typeof(quote) = 'object'),
  phase text NOT NULL DEFAULT 'idle' CHECK (phase IN ('idle','quoted','applying')),
  CHECK ((phase = 'idle') = (quote_id IS NULL AND quote IS NULL)),
  CHECK ((quote_id IS NULL) = (quote IS NULL))
);
ALTER TABLE public.inrcy_site_page_options ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inrcy_site_page_options FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.inrcy_site_page_options TO service_role;
GRANT UPDATE (quote_id,quote,phase) ON public.inrcy_site_page_options TO service_role;

-- A legacy default account and an approved establishment can otherwise point at
-- the same Stripe subscription. The binding must name one establishment and payer.
CREATE FUNCTION public.inrcy_site_page_contract_owned(p_account_id uuid,p_owner_id uuid,p_subscription_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH bindings AS (
   SELECT a.account_id,a.auth_user_id FROM public.inrcy_account_subscriptions a
   WHERE a.stripe_subscription_id=p_subscription_id
   UNION
   SELECT m.account_id,m.auth_user_id FROM public.subscriptions s
   JOIN public.inrcy_account_members m ON m.auth_user_id=s.user_id AND m.role='owner' AND m.is_default
   WHERE s.stripe_subscription_id=p_subscription_id
     AND NOT EXISTS(SELECT 1 FROM public.inrcy_account_subscriptions a WHERE a.account_id=m.account_id)
 )
 SELECT count(*)=1 AND coalesce(bool_and(account_id=p_account_id AND auth_user_id=p_owner_id),false) FROM bindings
$$;
REVOKE ALL ON FUNCTION public.inrcy_site_page_contract_owned(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_site_page_contract_owned(uuid,uuid,text) TO service_role;
CREATE UNIQUE INDEX inrcy_site_page_one_applying_contract ON public.inrcy_site_page_options ((quote->>'subscription')) WHERE phase='applying';
CREATE FUNCTION public.inrcy_site_page_confirm_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE payer uuid;
BEGIN
 IF NEW.phase='applying' AND OLD.phase='quoted' THEN
   SELECT auth_user_id INTO STRICT payer FROM public.inrcy_account_members WHERE account_id=NEW.account_id AND role='owner' FOR KEY SHARE;
   IF payer::text IS DISTINCT FROM NEW.quote->>'actor' OR public.inrcy_site_page_contract_owned(NEW.account_id,payer,NEW.quote->>'subscription') IS DISTINCT FROM true
     THEN RAISE EXCEPTION 'SITE_PAGE_QUOTE_CHANGED'; END IF;
 END IF;
 RETURN NEW;
END;$$;
REVOKE ALL ON FUNCTION public.inrcy_site_page_confirm_guard() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_site_page_confirm_guard() TO service_role;
CREATE TRIGGER inrcy_site_page_confirm_guard BEFORE UPDATE OF phase ON public.inrcy_site_page_options
FOR EACH ROW EXECUTE FUNCTION public.inrcy_site_page_confirm_guard();

-- Freeze pre-existing publications once. Future paid publications do not grant permanent upgrades.
INSERT INTO public.inrcy_site_page_options (account_id,legacy_pages)
SELECT s.account_id, greatest(4,least(8,jsonb_array_length(p.project_serialized::jsonb->'pages')))
FROM site_admin_pilot.site_static_sites s
JOIN site_admin_pilot.site_static_publications p ON p.id=s.current_publication_id AND p.account_id=s.account_id
WHERE p.status='applied' AND jsonb_typeof(p.project_serialized::jsonb->'pages')='array';

COMMIT;
