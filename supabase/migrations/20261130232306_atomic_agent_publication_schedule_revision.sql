-- All schedule mutations lock the publication before its dispatch rows.
-- service_role is the only caller; normal clients continue through scoped API routes.
create or replace function public.inrcy_patch_scheduled_publication(
  p_user_id uuid, p_scheduled_action_id uuid, p_expected_updated_at timestamptz, p_patch jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_row public.inr_agent_scheduled_actions%rowtype;
  v_action public.inr_agent_actions%rowtype;
  v_source text;
  v_date timestamptz;
  v_first timestamptz;
  v_selections jsonb;
  v_payload jsonb;
begin
  if p_user_id is null or p_expected_updated_at is null or jsonb_typeof(p_patch) is distinct from 'object'
    or exists(select 1 from jsonb_object_keys(p_patch) k where k not in ('scheduled_at','timezone','payload','title','summary','channels','status','last_error','executed_at','updated_at')) then
    return jsonb_build_object('outcome','invalid_request');
  end if;
  select * into v_row from public.inr_agent_scheduled_actions where id=p_scheduled_action_id and user_id=p_user_id;
  if not found then return jsonb_build_object('outcome','not_found'); end if;
  v_source := coalesce(v_row.payload->>'sourceActionId',v_row.payload#>>'{publishPayload,inrAgentActionId}');
  if v_source is null or v_source !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('outcome','invalid_request');
  end if;
  select * into v_action from public.inr_agent_actions where id=v_source::uuid and user_id=p_user_id for update;
  if not found then return jsonb_build_object('outcome','not_found'); end if;
  select * into v_row from public.inr_agent_scheduled_actions where id=p_scheduled_action_id and user_id=p_user_id for update;
  if not found then return jsonb_build_object('outcome','not_found'); end if;
  if coalesce(v_row.payload->>'sourceActionId',v_row.payload#>>'{publishPayload,inrAgentActionId}') is distinct from v_source then
    return jsonb_build_object('outcome','stale'); end if;
  if v_row.updated_at is distinct from p_expected_updated_at then return jsonb_build_object('outcome','stale'); end if;
  if v_row.action_type <> 'publication' or v_row.target_tool <> 'booster' or v_row.status <> 'scheduled'
    or coalesce(v_row.attempt_count,0) <> 0 or v_row.executed_at is not null then
    return jsonb_build_object('outcome','publication_started');
  end if;
  if p_patch ? 'status' and p_patch->>'status' <> 'scheduled' then return jsonb_build_object('outcome','invalid_request'); end if;
  begin v_date := case when p_patch ? 'scheduled_at' then (p_patch->>'scheduled_at')::timestamptz else v_row.scheduled_at end;
  exception when others then return jsonb_build_object('outcome','date_invalid'); end;
  if v_date is null or v_date <= v_now + interval '30 seconds' then return jsonb_build_object('outcome','date_invalid'); end if;
  if p_patch ? 'payload' and (jsonb_typeof(p_patch->'payload') is distinct from 'object'
    or coalesce(p_patch#>>'{payload,sourceActionId}',p_patch#>>'{payload,publishPayload,inrAgentActionId}') is distinct from v_source
    or p_patch#>>'{payload,sourceActionId}' is not null and p_patch#>>'{payload,sourceActionId}' <> v_source
    or p_patch#>>'{payload,publishPayload,inrAgentActionId}' is not null and p_patch#>>'{payload,publishPayload,inrAgentActionId}' <> v_source) then
    return jsonb_build_object('outcome','invalid_request'); end if;
  if p_patch ? 'channels' then
    if jsonb_typeof(p_patch->'channels') is distinct from 'array' or jsonb_array_length(p_patch->'channels')=0 then
      return jsonb_build_object('outcome','invalid_request'); end if;
  elsif coalesce(cardinality(v_row.channels),0)=0 then return jsonb_build_object('outcome','invalid_request'); end if;
  update public.inr_agent_scheduled_actions set scheduled_at=v_date,
    timezone=case when p_patch ? 'timezone' then p_patch->>'timezone' else timezone end,
    title=case when p_patch ? 'title' then p_patch->>'title' else title end,
    summary=case when p_patch ? 'summary' then p_patch->>'summary' else summary end,
    payload=case when p_patch ? 'payload' then p_patch->'payload' else payload end,
    channels=case when p_patch ? 'channels' then array(select jsonb_array_elements_text(p_patch->'channels')) else channels end,
    updated_at=v_now, last_error=null
    where id=p_scheduled_action_id and user_id=p_user_id returning * into v_row;
  select min(s.scheduled_at), coalesce(jsonb_agg(jsonb_build_object('channel',c.channel,'scheduledAt',s.scheduled_at) order by s.scheduled_at,c.channel),'[]'::jsonb)
    into v_first,v_selections from public.inr_agent_scheduled_actions s
    cross join lateral unnest(s.channels) as c(channel)
    where s.user_id=p_user_id and s.status='scheduled'
      and coalesce(s.payload->>'sourceActionId',s.payload#>>'{publishPayload,inrAgentActionId}')=v_source;
  v_payload := jsonb_set(coalesce(v_action.payload,'{}'::jsonb),'{scheduledExecution}',
    coalesce(v_action.payload->'scheduledExecution','{}'::jsonb)||jsonb_build_object('scheduledAt',v_first,'scheduleSelections',v_selections),true);
  if jsonb_typeof(v_payload->'editorialPlan')='object' then
    v_payload := jsonb_set(v_payload,'{editorialPlan}',v_payload->'editorialPlan'||jsonb_build_object('scheduledFor',v_first,'manuallyRescheduledAt',v_now),true);
  end if;
  update public.inr_agent_actions set scheduled_for=v_first,payload=v_payload,updated_at=v_now
    where id=v_action.id and user_id=p_user_id returning * into v_action;
  return jsonb_build_object('outcome','saved','scheduledAction',to_jsonb(v_row),'action',to_jsonb(v_action));
end; $$;

create or replace function public.inrcy_reschedule_agent_publication(
  p_user_id uuid,p_action_id uuid,p_expected_updated_at timestamptz,p_scheduled_for timestamptz
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v_now timestamptz:=clock_timestamp(); v_action public.inr_agent_actions%rowtype; v_payload jsonb; v_review jsonb; v_channels text[]; v_dates jsonb;
begin
  if p_scheduled_for is null or p_scheduled_for <= v_now+interval '30 seconds' then return jsonb_build_object('outcome','date_invalid'); end if;
  select * into v_action from public.inr_agent_actions where id=p_action_id and user_id=p_user_id for update;
  if not found then return jsonb_build_object('outcome','not_found'); end if;
  if p_expected_updated_at is null or v_action.updated_at is distinct from p_expected_updated_at then return jsonb_build_object('outcome','stale'); end if;
  if v_action.automation_key is distinct from 'publish' or v_action.action_type <> 'publication' or v_action.target_tool <> 'booster'
    or v_action.status not in ('prepared','pending_validation','pending','draft','refused','failed') or v_action.completed_at is not null then
    return jsonb_build_object('outcome','publication_started'); end if;
  perform 1 from public.inr_agent_scheduled_actions s where s.user_id=p_user_id
    and coalesce(s.payload->>'sourceActionId',s.payload#>>'{publishPayload,inrAgentActionId}')=p_action_id::text order by s.id for update;
  if exists(select 1 from public.inr_agent_scheduled_actions s where s.user_id=p_user_id
    and coalesce(s.payload->>'sourceActionId',s.payload#>>'{publishPayload,inrAgentActionId}')=p_action_id::text
    and (s.status in ('scheduled','running','done') or coalesce(s.attempt_count,0)>0 or s.executed_at is not null)) then
    return jsonb_build_object('outcome','publication_started'); end if;
  v_payload:=coalesce(v_action.payload,'{}'::jsonb); v_review:=coalesce(v_payload->'publicationRevisionReview','{}'::jsonb);
  if jsonb_typeof(v_payload->'editorialPlan') is distinct from 'object' and v_review->'required' is distinct from 'true'::jsonb then
    return jsonb_build_object('outcome','invalid_request'); end if;
  v_channels:=case when jsonb_typeof(v_payload->'selectedChannels')='array' then array(select jsonb_array_elements_text(v_payload->'selectedChannels')) else v_action.target_channels end;
  select coalesce(jsonb_agg(jsonb_build_object('channel',c,'scheduledAt',p_scheduled_for)),'[]'::jsonb) into v_dates from unnest(v_channels) c
    where not coalesce(v_payload#>'{publicationChannelSelection,excludedChannels}','[]'::jsonb) ? c;
  if jsonb_typeof(v_payload->'editorialPlan')='object' then v_payload:=jsonb_set(v_payload,'{editorialPlan}',v_payload->'editorialPlan'||jsonb_build_object('scheduledFor',p_scheduled_for,'manuallyRescheduledAt',v_now),true); end if;
  if v_review->'required'='true'::jsonb then v_payload:=jsonb_set(v_payload,'{publicationRevisionReview}',
    (v_review-'expiredAt'-'interruptedAt')||jsonb_build_object('scheduledFor',p_scheduled_for,'scheduleSelections',v_dates,'needsReschedule',false),true); end if;
  v_payload:=v_payload||jsonb_build_object('lastManualEdit',jsonb_build_object('editType','reschedule_editorial','editedAt',v_now,'previousScheduledFor',v_action.scheduled_for,'scheduledFor',p_scheduled_for));
  update public.inr_agent_actions set scheduled_for=p_scheduled_for,payload=v_payload,updated_at=v_now,last_error=null,
    status=case when status='refused' then 'pending_validation' else status end,
    refused_at=case when status='refused' then null else refused_at end
    where id=p_action_id and user_id=p_user_id returning * into v_action;
  return jsonb_build_object('outcome','saved','action',to_jsonb(v_action));
end; $$;

create or replace function public.inrcy_save_publication_revision(
  p_user_id uuid,p_action_id uuid,p_expected_updated_at timestamptz,p_payload jsonb,p_selected_channels text[],
  p_has_preview boolean default false,p_preview_text text default null,p_has_images boolean default false,p_image_assets jsonb default null,p_require_future boolean default false
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_now timestamptz:=clock_timestamp(); v_action public.inr_agent_actions%rowtype; v_row public.inr_agent_scheduled_actions%rowtype;
  v_approved boolean; v_needs_review boolean; v_payload jsonb; v_review jsonb; v_dates jsonb:='[]'::jsonb;
  v_ids uuid[]:=array[]::uuid[]; v_channels text[]; v_timezone text:='Europe/Paris'; v_first timestamptz; v_expired boolean:=false;
begin
  select * into v_action from public.inr_agent_actions where id=p_action_id and user_id=p_user_id for update;
  if not found then return jsonb_build_object('outcome','not_found'); end if;
  if p_expected_updated_at is null or v_action.updated_at is distinct from p_expected_updated_at then return jsonb_build_object('outcome','stale'); end if;
  if v_action.automation_key is distinct from 'publish' or v_action.action_type <> 'publication' or v_action.target_tool <> 'booster'
    or v_action.completed_at is not null or not (v_action.status in ('prepared','pending_validation','pending','draft','validated','scheduled') or v_action.status='failed' and v_action.validated_at is null) then
    return jsonb_build_object('outcome','publication_started'); end if;
  if jsonb_typeof(p_payload) is distinct from 'object' or p_has_images and jsonb_typeof(p_image_assets) is distinct from 'array' then return jsonb_build_object('outcome','invalid_request'); end if;
  v_approved:=v_action.status in ('validated','scheduled'); v_review:=coalesce(v_action.payload->'publicationRevisionReview','{}'::jsonb);
  v_needs_review:=v_approved or v_review->'required'='true'::jsonb;
  v_timezone:=coalesce(v_review->>'timezone','Europe/Paris');
  if v_approved then
    for v_row in select * from public.inr_agent_scheduled_actions s where s.user_id=p_user_id
      and coalesce(s.payload->>'sourceActionId',s.payload#>>'{publishPayload,inrAgentActionId}')=p_action_id::text
      and (s.status<>'cancelled' or s.payload->'publicationChannelSelectionPaused'='true'::jsonb)
      order by s.id for update loop
      if v_row.status in ('running','done','failed') or coalesce(v_row.attempt_count,0)>0 or v_row.executed_at is not null or v_row.status<>'cancelled' and v_row.scheduled_at<=v_now then
        return jsonb_build_object('outcome','publication_started'); end if;
      v_ids:=array_append(v_ids,v_row.id); v_timezone:=coalesce(v_row.timezone,v_timezone);
      v_channels:=case when jsonb_typeof(v_row.payload->'publicationChannelSelectionRowChannels')='array'
        then array(select jsonb_array_elements_text(v_row.payload->'publicationChannelSelectionRowChannels')) else v_row.channels end;
      select v_dates||coalesce(jsonb_agg(jsonb_build_object('channel',c,'scheduledAt',v_row.scheduled_at)),'[]'::jsonb) into v_dates from unnest(v_channels) c where c=any(p_selected_channels);
    end loop;
    if v_action.status='scheduled' and cardinality(v_ids)=0 then return jsonb_build_object('outcome','schedule_missing'); end if;
  else
    v_dates:=case when jsonb_typeof(v_review->'scheduleSelections')='array' then v_review->'scheduleSelections' else '[]'::jsonb end;
  end if;
  if v_needs_review and jsonb_array_length(v_dates)=0 and v_action.scheduled_for is not null then
    select coalesce(jsonb_agg(jsonb_build_object('channel',c,'scheduledAt',v_action.scheduled_for)),'[]'::jsonb) into v_dates from unnest(p_selected_channels) c;
  end if;
  begin select min((d->>'scheduledAt')::timestamptz),coalesce(bool_or((d->>'scheduledAt')::timestamptz<=v_now+interval '30 seconds'),false)
    into v_first,v_expired from jsonb_array_elements(v_dates) d where d->>'channel'=any(p_selected_channels);
  exception when others then return jsonb_build_object('outcome','date_invalid'); end;
  if p_require_future and (v_first is null or v_first<=v_now) then return jsonb_build_object('outcome','date_invalid'); end if;
  v_payload:=p_payload;
  if v_needs_review then
    v_payload:=jsonb_set(v_payload,'{scheduledExecution}',coalesce(v_payload->'scheduledExecution','{}'::jsonb)||jsonb_build_object('scheduledActionIds','[]'::jsonb),true);
    v_payload:=jsonb_set(v_payload,'{publicationRevisionReview}',jsonb_build_object('required',true,'editedAt',v_now,
      'scheduledFor',v_first,'scheduleSelections',v_dates,'timezone',v_timezone,'needsReschedule',v_first is null or v_expired),true);
  end if;
  -- No externally visible pause exists between retiring jobs and changing approval.
  update public.inr_agent_scheduled_actions set status='cancelled',channels=array[]::text[],updated_at=v_now,
    payload=coalesce(payload,'{}'::jsonb)||jsonb_build_object('publicationChannelSelectionRowChannels',to_jsonb(case when jsonb_typeof(payload->'publicationChannelSelectionRowChannels')='array' then array(select jsonb_array_elements_text(payload->'publicationChannelSelectionRowChannels')) else channels end),
      'publicationChannelSelectionPaused',false,'retiredForPublicationRevision',true)
    where user_id=p_user_id and id=any(v_ids);
  update public.inr_agent_actions set payload=v_payload,updated_at=v_now,last_error=null,
    preview_text=case when p_has_preview then p_preview_text else preview_text end,
    image_assets=case when p_has_images then p_image_assets else image_assets end,
    scheduled_for=case when v_needs_review then v_first else scheduled_for end,
    status=case when v_needs_review then 'pending_validation' else status end,
    validation_required=case when v_needs_review then true else validation_required end,
    execution_policy=case when v_needs_review then 'manual_validation' else execution_policy end,
    validated_at=case when v_needs_review then null else validated_at end,
    refused_at=case when v_needs_review then null else refused_at end
    where id=p_action_id and user_id=p_user_id returning * into v_action;
  return jsonb_build_object('outcome','saved','action',to_jsonb(v_action));
end; $$;

create or replace function public.inrcy_recover_publication_revisions(p_limit integer default 100,p_dry_run boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v_now timestamptz:=clock_timestamp(); v_action public.inr_agent_actions%rowtype; v_dates jsonb; v_channels text[]; v_first timestamptz; v_count integer:=0; v_payload jsonb;
begin
  for v_action in select a.* from public.inr_agent_actions a where a.automation_key='publish' and a.action_type='publication' and a.target_tool='booster'
    and a.status in ('scheduled','validated') and a.completed_at is null and a.updated_at<v_now-interval '5 minutes'
    and coalesce(a.payload#>'{publicationRevisionReview,required}','false'::jsonb)<>'true'::jsonb
    and exists(select 1 from public.inr_agent_scheduled_actions s where s.user_id=a.user_id and s.status='cancelled' and s.payload->'retiredForPublicationRevision'='true'::jsonb
      and coalesce(s.payload->>'sourceActionId',s.payload#>>'{publishPayload,inrAgentActionId}')=a.id::text and s.updated_at>=a.updated_at)
    order by a.updated_at,a.id limit greatest(1,least(p_limit,200)) for update skip locked loop
    perform 1 from public.inr_agent_scheduled_actions s where s.user_id=v_action.user_id
      and coalesce(s.payload->>'sourceActionId',s.payload#>>'{publishPayload,inrAgentActionId}')=v_action.id::text order by s.id for update;
    if exists(select 1 from public.inr_agent_scheduled_actions s where s.user_id=v_action.user_id
      and coalesce(s.payload->>'sourceActionId',s.payload#>>'{publishPayload,inrAgentActionId}')=v_action.id::text
      and (s.status in ('scheduled','running','done','failed') or coalesce(s.attempt_count,0)>0 or s.executed_at is not null
        or s.payload->'publicationChannelSelectionPaused'='true'::jsonb and coalesce(s.payload->'retiredForPublicationRevision','false'::jsonb)<>'true'::jsonb)) then continue; end if;
    select min(s.scheduled_at),coalesce(jsonb_agg(jsonb_build_object('channel',c.channel,'scheduledAt',s.scheduled_at)),'[]'::jsonb),array_agg(distinct c.channel)
      into v_first,v_dates,v_channels from public.inr_agent_scheduled_actions s
      cross join lateral jsonb_array_elements_text(coalesce(s.payload->'publicationChannelSelectionRowChannels','[]'::jsonb)) c(channel)
      where s.user_id=v_action.user_id and s.status='cancelled' and s.payload->'retiredForPublicationRevision'='true'::jsonb and s.updated_at>=v_action.updated_at
        and coalesce(s.payload->>'sourceActionId',s.payload#>>'{publishPayload,inrAgentActionId}')=v_action.id::text;
    if v_first is null or cardinality(v_channels)=0 then continue; end if;
    v_count:=v_count+1; if p_dry_run then continue; end if;
    v_payload:=coalesce(v_action.payload,'{}'::jsonb)||jsonb_build_object('selectedChannels',to_jsonb(v_channels),'channels',to_jsonb(v_channels));
    v_payload:=jsonb_set(v_payload,'{publicationChannelSelection}',coalesce(v_payload->'publicationChannelSelection','{}'::jsonb)||jsonb_build_object('excludedChannels','[]'::jsonb),true);
    v_payload:=jsonb_set(v_payload,'{scheduledExecution}',coalesce(v_payload->'scheduledExecution','{}'::jsonb)||jsonb_build_object('scheduledActionIds','[]'::jsonb),true);
    v_payload:=jsonb_set(v_payload,'{publicationRevisionReview}',jsonb_build_object('required',true,'interruptedAt',v_now,'scheduledFor',v_first,'scheduleSelections',v_dates,'timezone','Europe/Paris','needsReschedule',v_first<=v_now+interval '30 seconds'),true);
    update public.inr_agent_actions set status='pending_validation',validation_required=true,execution_policy='manual_validation',validated_at=null,refused_at=null,
      scheduled_for=v_first,payload=v_payload,updated_at=v_now,last_error='La modification a été interrompue. Vérifiez le contenu et les dates avant de valider à nouveau.'
      where id=v_action.id and user_id=v_action.user_id;
  end loop;
  return jsonb_build_object('recovered',v_count,'dryRun',p_dry_run);
end; $$;

revoke all on function public.inrcy_patch_scheduled_publication(uuid,uuid,timestamptz,jsonb) from public,anon,authenticated;
revoke all on function public.inrcy_reschedule_agent_publication(uuid,uuid,timestamptz,timestamptz) from public,anon,authenticated;
revoke all on function public.inrcy_save_publication_revision(uuid,uuid,timestamptz,jsonb,text[],boolean,text,boolean,jsonb,boolean) from public,anon,authenticated;
revoke all on function public.inrcy_recover_publication_revisions(integer,boolean) from public,anon,authenticated;
grant execute on function public.inrcy_patch_scheduled_publication(uuid,uuid,timestamptz,jsonb) to service_role;
grant execute on function public.inrcy_reschedule_agent_publication(uuid,uuid,timestamptz,timestamptz) to service_role;
grant execute on function public.inrcy_save_publication_revision(uuid,uuid,timestamptz,jsonb,text[],boolean,text,boolean,jsonb,boolean) to service_role;
grant execute on function public.inrcy_recover_publication_revisions(integer,boolean) to service_role;
