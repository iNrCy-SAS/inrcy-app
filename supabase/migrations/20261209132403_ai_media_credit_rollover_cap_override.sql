begin;

do $$ begin
  if to_regclass('public.ai_media_account_limits') is null
    or to_regprocedure('public.ai_media_credit_plan(uuid,text)') is null then
    raise exception 'AI_MEDIA_CREDIT_CAP_OVERRIDE_DEPENDENCY_MISSING';
  end if;
end $$;

-- Service-owned configuration; existing RLS and table grants remain unchanged.
-- NULL keeps the historical plan calculation for every existing account.
alter table public.ai_media_account_limits
  add column credit_rollover_cap_override integer
    check (credit_rollover_cap_override between 0 and 2000000);
comment on column public.ai_media_account_limits.credit_rollover_cap_override is
  'Optional included media-credit rollover ceiling independent of product access; never below the effective monthly base. Does not alter purchased credits or usage.';

create or replace function public.ai_media_credit_plan(p_account_id uuid,p_edition text)
returns table(base_limit integer,rollover_cap integer,studio_enabled boolean)
language plpgsql stable security invoker set search_path='' as $$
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
  v_base:=v_native+v_image*7+v_video*10;
  v_cap:=case when p_edition='basic' then v_base else
    greatest(v_image,case when p_edition='premium' then 150 else 70 end)*7
      +greatest(v_video,case when p_edition='standard' then 168 else 480 end)*10 end;
  return query select v_base,
    greatest(v_base,coalesce(v_overrides.credit_rollover_cap_override,v_cap)),
    v_plan.studio_enabled;
end $$;

commit;
