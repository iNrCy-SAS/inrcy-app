-- Preserve the exact owned refreshZone void ACK as JSON null, not SQL NULL.
-- The public/private gateway wrapper and SSL coordination remain unchanged.
create or replace function site_admin_pilot.site_ssl_before_gateway_finish(
 p_authority_id uuid,p_effect_id uuid,p_state text,p_result jsonb
)returns boolean language plpgsql security invoker set search_path='' as $$
declare e site_admin_pilot.site_native_gateway_effects%rowtype;v_result jsonb:=p_result;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_state is null or p_state not in('completed','unknown') or octet_length(p_result::text)>1048576 then raise exception 'SITE_SQL_GATEWAY_INVALID_REQUEST';end if;
 select * into e from site_admin_pilot.site_native_gateway_effects where id=p_effect_id and authority_id=p_authority_id for update;
 if not found then raise exception 'SITE_SQL_GATEWAY_SCOPE_REJECTED';end if;
 if p_state='completed' and p_result is null then
  -- Keep authenticated GET absence and the successful void DNS refresh ACK.
  -- The refresh mutation must belong to this exact slot operation. Other
  -- mutations, quota and qualification retain the missing-result guard.
  if e.operation<>'ovh' or e.slot_id is null
   or not exists(select 1 from site_admin_pilot.site_sql_pool_slots s
    where s.id=e.slot_id and s.authority_id=e.authority_id
     and(e.effect_key~'^ovh:[a-f0-9]{32}$'
      or e.effect_key=s.operation_id::text||':ovh:refreshZone'))
  then raise exception 'SITE_SQL_GATEWAY_INVALID_REQUEST';end if;
  if e.state not in('processing','completed')then raise exception 'SITE_SQL_GATEWAY_OUTCOME_UNKNOWN';end if;
  v_result:='null'::jsonb;
 end if;
 if e.state='completed' then if p_state<>'completed' or e.result is distinct from v_result then raise exception 'SITE_SQL_GATEWAY_REPLAY_CONFLICT';end if;return true;end if;
 if e.state<>'processing' then raise exception 'SITE_SQL_GATEWAY_OUTCOME_UNKNOWN';end if;
 update site_admin_pilot.site_native_gateway_effects set state=p_state,result=case when p_state='completed' then v_result else null end,completed_at=clock_timestamp()where id=e.id;
 return true;
end;$$;
revoke all on function site_admin_pilot.site_ssl_before_gateway_finish(uuid,uuid,text,jsonb)from public,anon,authenticated;
grant execute on function site_admin_pilot.site_ssl_before_gateway_finish(uuid,uuid,text,jsonb)to service_role;
