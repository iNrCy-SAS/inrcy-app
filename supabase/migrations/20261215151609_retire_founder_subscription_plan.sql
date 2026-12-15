begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- All former accounts have been assigned an explicit current plan. Their
-- individual allowances, balances, financial history and rights are unchanged.
lock table public.subscriptions,public.inrcy_account_subscriptions in access exclusive mode;
do $$ begin
  if exists(select from public.subscriptions where plan::text='Founder' or app_edition='founder')
    or exists(select from public.inrcy_account_subscriptions where plan::text='Founder' or app_edition='founder')
  then raise exception 'RETIRED_PLAN_ACCOUNTS_MUST_BE_MIGRATED_FIRST'; end if;
end $$;
update public.subscriptions set
 scheduled_plan=case when scheduled_plan::text='Founder' then plan else scheduled_plan end,
 requested_plan=case when requested_plan::text='Founder' then plan else requested_plan end
where scheduled_plan::text='Founder' or requested_plan::text='Founder';

drop view public.admin_ai_media_quota_overview;
drop trigger trg_sync_subscription_app_edition_from_plan on public.subscriptions;
alter table public.subscriptions alter column plan drop default;
alter table public.inrcy_account_subscriptions alter column plan drop default,
 drop constraint inrcy_account_subscription_approved_offer,
 drop constraint inrcy_account_subscriptions_app_edition_check;
alter type public.subscription_plan rename to subscription_plan_retired;
create type public.subscription_plan as enum('Trial','Standard','Premium','Basic');
alter table public.subscriptions
 alter column plan type public.subscription_plan using plan::text::public.subscription_plan,
 alter column scheduled_plan type public.subscription_plan using scheduled_plan::text::public.subscription_plan,
 alter column requested_plan type public.subscription_plan using requested_plan::text::public.subscription_plan;
alter table public.inrcy_account_subscriptions alter column plan type public.subscription_plan using plan::text::public.subscription_plan;
alter table public.subscriptions alter column plan set default 'Trial'::public.subscription_plan,
 drop constraint subscriptions_app_edition_check,
 add constraint subscriptions_app_edition_check check(app_edition in ('basic','standard','premium'));
alter table public.inrcy_account_subscriptions alter column plan set default 'Premium'::public.subscription_plan,
 add constraint inrcy_account_subscription_approved_offer check(plan in ('Standard','Premium')),
 add constraint inrcy_account_subscriptions_app_edition_check check(
  (plan='Standard' and app_edition='standard') or (plan='Premium' and app_edition='premium'));
CREATE OR REPLACE FUNCTION public.sync_subscription_app_edition_from_plan()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.plan::text in ('Starter', 'Accel', 'Speed') then
    new.plan := case pg_catalog.lower(pg_catalog.btrim(new.app_edition))
      when 'premium' then 'Premium'::public.subscription_plan
      else 'Standard'::public.subscription_plan
    end;
  end if;
  if new.scheduled_plan::text in ('Starter', 'Accel', 'Speed') then
    new.scheduled_plan := case pg_catalog.lower(pg_catalog.btrim(new.app_edition))
      when 'premium' then 'Premium'::public.subscription_plan
      else 'Standard'::public.subscription_plan
    end;
  end if;
  if new.requested_plan::text in ('Starter', 'Accel', 'Speed') then
    new.requested_plan := case pg_catalog.lower(pg_catalog.btrim(new.app_edition))
      when 'premium' then 'Premium'::public.subscription_plan
      else 'Standard'::public.subscription_plan
    end;
  end if;
  new.app_edition := case new.plan::text
    when 'Trial' then 'standard'
    when 'Basic' then 'basic' when 'Standard' then 'standard'
    when 'Premium' then 'premium'
    else null
  end;
  if new.app_edition is null then
    raise exception 'SUBSCRIPTION_PLAN_UNKNOWN_VALUE';
  end if;
  return new;
end;
$function$;

create trigger trg_sync_subscription_app_edition_from_plan
before insert or update of plan,scheduled_plan,requested_plan,app_edition on public.subscriptions
for each row execute function public.sync_subscription_app_edition_from_plan();

CREATE OR REPLACE FUNCTION site_pro_creation.premium_active(p_account_id uuid, p_actor_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 WITH owners AS (
   SELECT auth_user_id,is_default,count(*) OVER () AS cardinality FROM public.inrcy_account_members
   WHERE account_id=p_account_id AND role='owner'
 ), contracts AS (
   SELECT a.plan::text AS plan,a.app_edition::text AS edition,a.status::text AS status,a.start_date,a.end_date
   FROM owners o JOIN public.inrcy_account_subscriptions a ON a.auth_user_id=o.auth_user_id AND a.account_id=p_account_id WHERE o.cardinality=1
   UNION ALL
   SELECT l.plan::text,l.app_edition::text,l.status::text,l.start_date,l.end_date FROM owners o
   JOIN public.subscriptions l ON l.user_id=o.auth_user_id WHERE o.cardinality=1 AND o.is_default
     AND NOT EXISTS(SELECT 1 FROM public.inrcy_account_subscriptions a WHERE a.account_id=p_account_id AND a.auth_user_id=o.auth_user_id)
 ), normalized AS (
   SELECT lower(trim(plan)) AS plan,lower(trim(edition)) AS edition,status,start_date,end_date FROM contracts
 )
 SELECT site_pro_creation.member_scope(p_account_id,p_actor_id) AND EXISTS(
  SELECT 1 FROM normalized WHERE lower(trim(status))='active' AND (start_date IS NULL OR start_date<=now())
   AND (end_date IS NULL OR end_date>=current_date) AND CASE
   WHEN plan IN ('basic','basique','inrcy basic','inrcy basique','inrcy-basic','inrcy_basic','standard','trial','inrcy standard','inrcy-standard','inrcy_standard') THEN false
   WHEN plan IN ('premium','inrcy premium','inrcy-premium','inrcy_premium') THEN true
   WHEN coalesce(edition,'')<>'' THEN edition IN ('premium')
   ELSE plan IN ('starter','accel','speed') END);
$function$;

CREATE OR REPLACE FUNCTION public.inrcy_inr_agent_publication_plan_rights(p_user_id uuid)
 RETURNS TABLE(can_use_high_frequency boolean, can_publish_without_validation boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_plan text;
  v_active boolean;
  v_owner_id uuid;
  v_owners uuid[];
begin
  can_use_high_frequency := false;
  can_publish_without_validation := false;
  if p_user_id is null then return next; return; end if;

  -- A private establishment contract has precedence even when inactive. Its
  -- binding must still match the owner, including after a membership change.
  select a.plan::text,
         (a.status = 'active' or (a.status = 'trialing' and
           (a.start_date::timestamp at time zone 'UTC') + interval '21 days' > now())),
         a.auth_user_id
    into v_plan, v_active, v_owner_id
    from public.inrcy_account_subscriptions a where a.account_id = p_user_id;
  if found then
    if not exists (select 1 from public.inrcy_account_members m where m.account_id = p_user_id
      and m.auth_user_id = v_owner_id and m.role = 'owner') then return next; return; end if;
  else
    select array_agg(m.auth_user_id) into v_owners
      from public.inrcy_account_members m where m.account_id = p_user_id and m.role = 'owner';
    if cardinality(v_owners) > 1 then return next; return; end if;
    v_owner_id := coalesce(v_owners[1], p_user_id);
    -- Legacy accounts may store the subscription on their own UUID.
    select s.plan::text, (s.status = 'active' or (s.status = 'trialing' and
           coalesce(s.trial_end_at, (s.start_date::timestamp at time zone 'UTC') + interval '21 days') > now()))
      into v_plan, v_active from public.subscriptions s
      where s.user_id in (v_owner_id, p_user_id)
      order by (s.user_id = v_owner_id) desc limit 1;
  end if;
  if v_active is true then
    can_use_high_frequency := coalesce(v_plan in ('Premium'), false);
    can_publish_without_validation := coalesce(v_plan in ('Trial','Standard','Premium'), false);
  end if;
  return next;
end;
$function$;

CREATE OR REPLACE FUNCTION public.inrcy_site_workspace_photo_job(p_account_id uuid, p_actor_id uuid, p_request_id uuid, p_input_hash text, p_project_id text, p_project_hash text, p_slot integer, p_edition text, p_event text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare job public.inrcy_site_workspace_photo_jobs%rowtype; receipt jsonb; claimed boolean:=false;
begin
  perform public.inrcy_site_assert_edit_access(p_account_id,p_actor_id);
  if p_request_id is null or p_input_hash is null or p_input_hash !~ '^[0-9a-f]{64}$' or p_project_hash is null
    or p_project_hash !~ '^[0-9a-f]{64}$' or p_project_id is null or length(p_project_id) not between 1 and 100
    or p_slot is not null and p_slot not between 0 and 29 or p_edition is null or p_edition not in ('basic','standard','premium')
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
end $function$;

CREATE OR REPLACE FUNCTION public.inrcy_site_studio_period(p_account_id uuid, p_actor_id uuid)
 RETURNS date
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
  WHEN v_label IN ('premium','standard') THEN v_label
  WHEN v_label='' AND v_plan IN ('starter','accel','speed') THEN 'premium'
  ELSE 'basic' END;
 -- The single approved product reviewer has Premium access only with a
 -- subscription, just as in resolveDashboardEditionForRole.
 IF p_account_id='dc41bc01-bfb1-43b3-9a1f-060def1f893f'::uuid AND (v_plan<>'' OR v_label<>'') THEN
  IF EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_account_id AND p.role='reviewer') THEN
   v_edition:='premium';
  END IF;
 END IF;
 -- v4 calls ai_media_credit_prepare before expiring old media holds. In
 -- particular, do not acquire a separate lock before its first legacy import.
 -- The native pool and account transaction locks cover every subsequent write.
 SELECT q.period_start INTO STRICT v_period
  FROM public.get_ai_media_generation_quota_v4(p_account_id,p_actor_id,v_edition) q
  WHERE q.wallet_ready AND q.account_id=p_account_id AND q.quota_unit='credit';
 RETURN v_period;
END; $function$;

-- Archived Site agreements remain readable but cannot provide product access.
create or replace function site_admin_pilot.site_creation_entitlement_historical_status(p_account_id uuid)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('active',false,'validFrom',e.valid_from,'validUntil',e.valid_until,
  'approved',e.approved_by is not null and e.approved_at is not null and e.agreement_proof_hash is not null,
  'billed',p.account_id=e.account_id and p.billing_provider=e.billing_provider and p.billing_reference=e.billing_reference
   and p.amount_ht_cents=e.amount_ht_cents and p.currency=e.currency and p.valid_from=e.valid_from and p.valid_until=e.valid_until
   and p.settled_at<=now() and p.payment_proof_hash is not null,'version',e.version)
 from site_admin_pilot.site_creation_entitlements e join site_admin_pilot.site_creation_entitlement_payments p on p.id=e.payment_id where e.account_id=p_account_id;
$$;
drop function site_admin_pilot.site_creation_entitlement_founder_active(uuid);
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
  -- A pre-deployment client can still send the retired label. Resolve its
  -- already migrated account without reintroducing a subscription status.
  if p_edition='founder' then
    select coalesce(a.app_edition,s.app_edition,'standard') into p_edition
    from public.inrcy_account_members m
    left join public.inrcy_account_subscriptions a on a.account_id=m.account_id and a.auth_user_id=m.auth_user_id
    left join public.subscriptions s on s.user_id=m.auth_user_id
    where m.account_id=p_account_id and m.role='owner'
    order by m.is_default desc,m.auth_user_id limit 1;
    p_edition:=case when p_edition in ('basic','standard','premium') then p_edition else 'standard' end;
  end if;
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
delete from public.ai_media_plan_limits where edition='founder';
alter table public.ai_media_plan_limits drop constraint ai_media_plan_limits_edition_check,
 add constraint ai_media_plan_limits_edition_check check(edition in ('basic','standard','premium'));
delete from public.business_dna_analysis_plan_limits where edition='founder';
alter table public.business_dna_analysis_plan_limits drop constraint if exists business_dna_analysis_plan_limits_edition_check,
 add constraint business_dna_analysis_plan_limits_edition_check check(edition in ('basic','standard','premium','admin'));
-- Completed media jobs are audit history. New jobs can only use a current edition.
create or replace function public.inrcy_require_current_job_edition() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.edition not in ('basic','standard','premium') and (tg_op='INSERT' or new.edition is distinct from old.edition)
 then raise exception 'AI_MEDIA_INVALID_EDITION'; end if;
 return new;
end $$;
revoke all on function public.inrcy_require_current_job_edition() from public,anon,authenticated;
create trigger require_current_job_edition before insert or update of edition on public.ai_media_generation_jobs
 for each row execute function public.inrcy_require_current_job_edition();
create trigger require_current_job_edition before insert or update of edition on public.inrcy_site_workspace_photo_jobs
 for each row execute function public.inrcy_require_current_job_edition();
create view public.admin_ai_media_quota_overview with(security_invoker=true) as WITH current_period AS (
         SELECT date_trunc('month'::text, timezone('UTC'::text, now()))::date AS period_start
        ), account_identity AS (
         SELECT a.id AS account_id,
            a.display_name AS account_name,
            a.created_by_auth_user_id,
            COALESCE(a.created_by_auth_user_id, primary_member.auth_user_id) AS primary_auth_user_id
           FROM inrcy_accounts a
             LEFT JOIN LATERAL ( SELECT m.auth_user_id
                   FROM inrcy_account_members m
                  WHERE m.account_id = a.id
                  ORDER BY (
                        CASE m.role
                            WHEN 'owner'::text THEN 0
                            WHEN 'admin'::text THEN 1
                            ELSE 2
                        END), m.is_default DESC, m.created_at
                 LIMIT 1) primary_member ON true
        ), current_usage AS (
         SELECT usage_1.account_id,
            usage_1.period_start,
            max(usage_1.base_limit) FILTER (WHERE usage_1.media_kind = 'image'::text) AS image_base_limit,
            max(usage_1.allocated_limit) FILTER (WHERE usage_1.media_kind = 'image'::text) AS image_limit,
            max(usage_1.used_count) FILTER (WHERE usage_1.media_kind = 'image'::text) AS image_used_count,
            max(usage_1.reserved_count) FILTER (WHERE usage_1.media_kind = 'image'::text) AS image_reserved_count,
            max(usage_1.base_limit) FILTER (WHERE usage_1.media_kind = 'video'::text) AS video_base_limit_seconds,
            max(usage_1.allocated_limit) FILTER (WHERE usage_1.media_kind = 'video'::text) AS video_limit_seconds,
            max(usage_1.used_count) FILTER (WHERE usage_1.media_kind = 'video'::text) AS video_used_seconds,
            max(usage_1.reserved_count) FILTER (WHERE usage_1.media_kind = 'video'::text) AS video_reserved_seconds,
            max(usage_1.updated_at) AS quota_updated_at
           FROM ai_media_monthly_usage usage_1
             JOIN current_period period_1 ON period_1.period_start = usage_1.period_start
          GROUP BY usage_1.account_id, usage_1.period_start
        )
 SELECT identity.account_id,
    identity.account_name,
    identity.created_by_auth_user_id,
    identity.primary_auth_user_id,
    COALESCE(owner.email, latest_subscription.contact_email::character varying) AS primary_email,
    latest_subscription.plan AS subscription_plan,
    latest_subscription.status AS subscription_status,
    latest_subscription.app_edition AS subscription_edition,
    latest_subscription.trial_start_at,
    latest_subscription.trial_end_at,
    period.period_start AS quota_period_start,
    usage.account_id IS NOT NULL AS quota_initialized,
        CASE
            WHEN usage.account_id IS NULL THEN 'not_initialized'::text
            WHEN COALESCE(usage.image_reserved_count, 0) > 0 OR COALESCE(usage.video_reserved_seconds, 0) > 0 THEN 'generation_in_progress'::text
            ELSE 'ready'::text
        END AS quota_state,
    usage.image_base_limit,
    usage.image_limit,
    COALESCE(usage.image_used_count, 0) AS image_used_count,
    COALESCE(usage.image_reserved_count, 0) AS image_reserved_count,
        CASE
            WHEN usage.account_id IS NULL THEN NULL::integer
            ELSE GREATEST(COALESCE(usage.image_limit, 0) - COALESCE(usage.image_used_count, 0) - COALESCE(usage.image_reserved_count, 0), 0)
        END AS image_remaining_count,
    usage.video_base_limit_seconds,
    usage.video_limit_seconds,
    COALESCE(usage.video_used_seconds, 0) AS video_used_seconds,
    COALESCE(usage.video_reserved_seconds, 0) AS video_reserved_seconds,
        CASE
            WHEN usage.account_id IS NULL THEN NULL::integer
            ELSE GREATEST(COALESCE(usage.video_limit_seconds, 0) - COALESCE(usage.video_used_seconds, 0) - COALESCE(usage.video_reserved_seconds, 0), 0)
        END AS video_remaining_seconds,
    usage.quota_updated_at
   FROM account_identity identity
     CROSS JOIN current_period period
     LEFT JOIN LATERAL ( SELECT subscription.contact_email,
            subscription.plan,
            subscription.status,
            subscription.app_edition,
            subscription.trial_start_at,
            subscription.trial_end_at
           FROM subscriptions subscription
          WHERE subscription.user_id = identity.account_id
          ORDER BY subscription.updated_at DESC NULLS LAST, subscription.start_date DESC NULLS LAST
         LIMIT 1) latest_subscription ON true
     LEFT JOIN auth.users owner ON owner.id = identity.primary_auth_user_id
     LEFT JOIN current_usage usage ON usage.account_id = identity.account_id AND usage.period_start = period.period_start;
alter view public.admin_ai_media_quota_overview owner to postgres;
revoke all on public.admin_ai_media_quota_overview from public,anon,authenticated;
grant all on public.admin_ai_media_quota_overview to service_role;
drop type public.subscription_plan_retired;
-- Recompile the private-offer trigger's local subscription_plan variable against
-- the new enum OID, including in sessions that used it before this transaction.
do $$ begin
 execute pg_catalog.pg_get_functiondef('public.inrcy_preserve_account_subscription_offer()'::regprocedure);
end $$;
notify pgrst,'reload schema';
commit;
