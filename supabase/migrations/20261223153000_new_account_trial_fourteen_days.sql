-- Honor every recorded trial end. Only the fallback for a missing end changes.
-- Preserve ownership, grants and security settings on both access checks.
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
           (a.start_date::timestamp at time zone 'UTC') + interval '14 days' > now())),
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
           coalesce(s.trial_end_at, (s.start_date::timestamp at time zone 'UTC') + interval '14 days') > now()))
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

CREATE OR REPLACE FUNCTION private.can_use_accounting(p_account_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.accounting_access_grants g
    join public.inrcy_account_members m on m.account_id=g.account_id and m.role='owner'
    left join public.inrcy_account_subscriptions a
      on a.account_id=g.account_id and a.auth_user_id=m.auth_user_id
    left join public.subscriptions s on s.user_id=m.auth_user_id
    where g.account_id::text=p_account_id
      and public.inrcy_can_access_account(g.account_id)
      and case when a.account_id is not null then a.status='active'
               else s.status='active' or (
                 s.status='trialing' and coalesce(s.trial_end_at, (s.start_date::timestamp at time zone 'UTC') + interval '14 days') > now()
               ) end
  );
$function$;
