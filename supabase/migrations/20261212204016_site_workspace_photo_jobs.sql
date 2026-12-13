-- Site Web pays for the illustration through a creation slot or the shared
-- site allowance. Studio's media wallet and its in-flight jobs stay independent.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
create table public.inrcy_site_workspace_photo_jobs (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.inrcy_accounts(id),
  actor_id uuid not null,
  request_id uuid not null,
  input_hash text not null check (input_hash ~ '^[0-9a-f]{64}$'),
  project_id text not null check (length(project_id) between 1 and 100),
  project_hash text not null check (project_hash ~ '^[0-9a-f]{64}$'),
  slot integer check (slot between 0 and 29),
  state text not null check (state in ('reserved','dispatched','completed','released')),
  edition text not null check (edition in ('basic','standard','premium','founder')),
  media_id uuid,
  created_at timestamptz not null default now(),
  unique(account_id,request_id)
);
alter table public.inrcy_site_workspace_photo_jobs enable row level security;
revoke all on public.inrcy_site_workspace_photo_jobs from public, anon, authenticated, service_role;
grant select,insert,update on public.inrcy_site_workspace_photo_jobs to service_role;

create function public.inrcy_site_workspace_photo_job(p_account_id uuid,p_actor_id uuid,p_request_id uuid,
  p_input_hash text,p_project_id text,p_project_hash text,p_slot integer,p_edition text,p_event text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare job public.inrcy_site_workspace_photo_jobs%rowtype; receipt jsonb; claimed boolean:=false;
begin
  perform public.inrcy_site_workspace_edit_window(p_account_id,p_actor_id);
  if p_request_id is null or p_input_hash is null or p_input_hash !~ '^[0-9a-f]{64}$' or p_project_hash is null
    or p_project_hash !~ '^[0-9a-f]{64}$' or p_project_id is null or length(p_project_id) not between 1 and 100
    or p_slot is not null and p_slot not between 0 and 29 or p_edition is null or p_edition not in ('basic','standard','premium','founder')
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
end $$;
revoke all on function public.inrcy_site_workspace_photo_job(uuid,uuid,uuid,text,text,text,integer,text,text) from public,anon,authenticated;
grant execute on function public.inrcy_site_workspace_photo_job(uuid,uuid,uuid,text,text,text,integer,text,text) to service_role;

-- This AFTER trigger runs before ai_media_complete_temporary_draft_quota on the
-- same row. Its completed provenance record needs no Studio wallet reservation.
create function public.inrcy_site_workspace_photo_finish() returns trigger
language plpgsql security definer set search_path='' as $$
declare job public.inrcy_site_workspace_photo_jobs%rowtype;
begin
  if new.source<>'ai_media_generation_draft' or new.is_active is distinct from false or new.upload_status<>'uploaded'
    or new.media_type<>'image' or new.client_media_key is null or new.client_media_key !~ '^ai-media:[a-f0-9-]{36}$' then return new; end if;
  select * into job from public.inrcy_site_workspace_photo_jobs
    where id=substr(new.client_media_key,10)::uuid and account_id=new.user_id for update;
  if not found then return new; end if;
  if job.state='completed' and job.media_id=new.id then return new; end if;
  if job.state<>'dispatched' or new.bucket_name<>'inrcy-pro-media' or new.storage_path not like 'users/'||job.account_id::text||'/ai-generated/image/%'
    then raise exception 'SITE_EDIT_WINDOW_CONFLICT'; end if;
  if job.slot is null then perform public.inrcy_site_workspace_photo_edit(job.account_id,job.actor_id,job.request_id,job.input_hash,'complete'); end if;
  insert into public.ai_media_generation_jobs(id,account_id,actor_auth_user_id,request_key,request_fingerprint,media_kind,surface,
    edition,monthly_limit,quota_period_start,quota_unit,quota_amount,purchased_quota_amount,status,reservation_expires_at,output_media_id,completed_at,metadata)
    values(job.id,job.account_id,job.actor_id,'site-web:'||job.request_id::text,job.input_hash,'image','studio',
      job.edition,1,date_trunc('month',now())::date,'item',1,0,'completed',now()+interval '15 minutes',new.id,now(),
      jsonb_build_object('site_workspace',true,'site_credits',case when job.slot is null then 1 else 0 end));
  update public.inrcy_site_workspace_photo_jobs set state='completed',media_id=new.id where id=job.id;
  return new;
end $$;
revoke all on function public.inrcy_site_workspace_photo_finish() from public,anon,authenticated,service_role;
create trigger aa_inrcy_site_workspace_photo_finish after insert or update of source,is_active,upload_status
on public.pro_media_library for each row execute function public.inrcy_site_workspace_photo_finish();
commit;
