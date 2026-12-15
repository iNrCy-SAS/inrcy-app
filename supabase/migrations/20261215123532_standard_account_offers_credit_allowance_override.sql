-- Allow verified Standard offers without changing their Stripe billing terms.
-- Keep existing Premium offers and account-owner checks.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
ALTER TABLE public.inrcy_account_subscriptions
  DROP CONSTRAINT inrcy_account_subscription_premium_offer,
  DROP CONSTRAINT inrcy_account_subscriptions_app_edition_check,
  ADD CONSTRAINT inrcy_account_subscription_approved_offer
    CHECK (plan IN ('Standard'::public.subscription_plan,'Premium'::public.subscription_plan)),
  ADD CONSTRAINT inrcy_account_subscriptions_app_edition_check
    CHECK ((plan='Standard'::public.subscription_plan AND app_edition='standard')
      OR (plan='Premium'::public.subscription_plan AND app_edition='premium'));
CREATE OR REPLACE FUNCTION public.inrcy_preserve_account_subscription_offer()
RETURNS trigger LANGUAGE plpgsql SET search_path TO ''
AS $function$
declare
  v_plan public.subscription_plan;
  v_edition text;
begin
  select s.plan,s.app_edition into v_plan,v_edition
  from public.inrcy_account_subscriptions s
  join public.inrcy_account_members m
    on m.account_id=s.account_id and m.auth_user_id=s.auth_user_id and m.role='owner'
  where s.account_id=new.user_id and s.auth_user_id=new.user_id
    and s.stripe_subscription_id=new.stripe_subscription_id
    and s.stripe_customer_id=new.stripe_customer_id;
  if found then
    new.plan:=v_plan;
    new.app_edition:=v_edition;
  end if;
  return new;
end $function$;
-- An explicit monthly credit allowance is independent of product access.
-- NULL preserves every existing allowance and override.
ALTER TABLE public.ai_media_account_limits
  ADD COLUMN credit_monthly_limit_override integer
  CONSTRAINT ai_media_account_limits_credit_monthly_limit_override_check
    CHECK (credit_monthly_limit_override BETWEEN 0 AND 1000000);
CREATE OR REPLACE FUNCTION public.ai_media_credit_plan(p_account_id uuid, p_edition text)
 RETURNS TABLE(base_limit integer, rollover_cap integer, studio_enabled boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_plan public.ai_media_plan_limits%rowtype;
  v_overrides public.ai_media_account_limits%rowtype;
  v_image integer;
  v_video integer;
  v_native integer;
  v_base integer;
  v_cap integer;
begin
  select * into v_plan from public.ai_media_plan_limits where edition=p_edition;
  if not found then raise exception 'AI_MEDIA_INVALID_EDITION'; end if;
  select * into v_overrides from public.ai_media_account_limits where account_id=p_account_id;
  v_image:=coalesce(v_overrides.image_monthly_limit_override,v_plan.image_monthly_limit);
  v_video:=coalesce(v_overrides.video_monthly_limit_override,v_plan.video_monthly_limit);
  v_native:=case when p_edition='basic' then 50 else 0 end;
  v_base:=coalesce(v_overrides.credit_monthly_limit_override,v_native+v_image*7+v_video*10);
  v_cap:=case when p_edition='basic' then v_base else
    greatest(v_image,case when p_edition='premium' then 150 else 70 end)*7
      +greatest(v_video,case when p_edition='standard' then 168 else 480 end)*10 end;
  return query select v_base,
    greatest(v_base,coalesce(v_overrides.credit_rollover_cap_override,v_cap)),
    v_plan.studio_enabled;
end $function$;

COMMENT ON COLUMN public.ai_media_account_limits.credit_monthly_limit_override
  IS 'Admin-approved monthly included media credits; NULL keeps edition and legacy account allowances.';
