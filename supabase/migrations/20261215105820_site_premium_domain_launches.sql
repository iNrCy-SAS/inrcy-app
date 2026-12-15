-- One namespace for host names and certificate budgets. No tenant ever receives infrastructure rights.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
create function site_admin_pilot.assert_domain_scope(p_account_id uuid,p_actor_id uuid)
returns void language plpgsql stable security definer set search_path='' as $$
begin
 if p_account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid then
  perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 elsif not exists(select 1 from public.inrcy_account_members m where m.account_id=p_account_id and m.auth_user_id=p_actor_id and m.role='owner')
    or site_pro_creation.premium_active(p_account_id,p_actor_id) is distinct from true then
  raise exception 'SITE_ACCESS_DENIED';
 end if;
end;$$;
revoke all on function site_admin_pilot.assert_domain_scope(uuid,uuid) from public,anon,authenticated;
grant execute on function site_admin_pilot.assert_domain_scope(uuid,uuid) to service_role;

-- A launch references either a pilot receipt or a professional receipt. Preserve
-- the four existing FKs for pilot rows through discriminator-generated columns.
alter table site_admin_pilot.site_static_domain_launches
 add column purchase_claimed boolean not null default false,
 add constraint pro_purchase_claim check (not purchase_claimed or
   (account_id<>'636340f6-2017-4b1c-b698-49b3e1c7c482' and mode in ('choose','ai') and phase<>'cancelled')),
 drop constraint site_static_domain_launches_site_id_fkey,
 add column pilot_site_id uuid generated always as (case when account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid then site_id end) stored references site_admin_pilot.site_static_sites(id),
 add column pro_site_id uuid generated always as (case when account_id<>'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid then site_id end) stored references public.inrcy_pro_site_static_sites(id),
 drop constraint site_static_domain_launches_initial_publication_id_fkey,
 add column pilot_initial_publication_id uuid generated always as (case when account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid then initial_publication_id end) stored references site_admin_pilot.site_static_publications(id),
 add column pro_initial_publication_id uuid generated always as (case when account_id<>'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid then initial_publication_id end) stored references public.inrcy_pro_site_static_publications(id),
 drop constraint site_static_domain_launches_stage_publication_id_fkey,
 add column pilot_stage_publication_id uuid generated always as (case when account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid then stage_publication_id end) stored references site_admin_pilot.site_static_publications(id),
 add column pro_stage_publication_id uuid generated always as (case when account_id<>'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid then stage_publication_id end) stored references public.inrcy_pro_site_static_publications(id),
 drop constraint site_static_domain_launches_activation_publication_id_fkey,
 add column pilot_activation_publication_id uuid generated always as (case when account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid then activation_publication_id end) stored references site_admin_pilot.site_static_publications(id),
 add column pro_activation_publication_id uuid generated always as (case when account_id<>'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid then activation_publication_id end) stored references public.inrcy_pro_site_static_publications(id);
-- Professional drafts (TXT challenges and unapproved quotes) coexist. The
-- first verified TXT record or approved purchase takes the same unique claim.
drop index site_admin_pilot.site_static_domain_current_name;
create unique index site_static_domain_current_name on site_admin_pilot.site_static_domain_launches(domain)
 where phase<>'cancelled' and (account_id='636340f6-2017-4b1c-b698-49b3e1c7c482' or purchase_claimed or ownership_verified_at is not null);
alter function site_admin_pilot.site_static_domain_begin(uuid,uuid,uuid,uuid,uuid,text,text,text) rename to site_pilot_domain_begin;
alter function site_admin_pilot.site_static_domain_save(uuid,uuid,uuid,integer,jsonb) rename to site_pilot_domain_save;
revoke all on function site_admin_pilot.site_pilot_domain_begin(uuid,uuid,uuid,uuid,uuid,text,text,text),site_admin_pilot.site_pilot_domain_save(uuid,uuid,uuid,integer,jsonb) from public,anon,authenticated,service_role;

create or replace function site_admin_pilot.site_static_domain_begin(p_account_id uuid,p_actor_id uuid,p_site_id uuid,p_publication_id uuid,p_idempotency_key uuid,p_domain text,p_mode text,p_challenge_value text) returns uuid
language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare s public.inrcy_pro_site_static_sites%rowtype;p public.inrcy_pro_site_static_publications%rowtype;l site_admin_pilot.site_static_domain_launches%rowtype;
begin
 perform site_admin_pilot.assert_domain_scope(p_account_id,p_actor_id);
 if p_account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid then
   return site_admin_pilot.site_pilot_domain_begin(p_account_id,p_actor_id,p_site_id,p_publication_id,p_idempotency_key,p_domain,p_mode,p_challenge_value);
 end if;
 if p_mode is null or p_mode not in ('existing','choose','ai') or p_domain is null or length('_inrcy-verification.'||p_domain)>253
    or p_domain !~ '^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9](?:[a-z0-9-]{0,57}[a-z0-9])?)$'
    or p_domain like '%..%' or p_domain ~ '(^|[.])inrcy[.](fr|com)$' then raise exception 'SITE_DOMAIN_INVALID_REQUEST';end if;
 select * into s from public.inrcy_pro_site_static_sites where id=p_site_id and account_id=p_account_id for update;
 if not found or exists(select 1 from public.inrcy_pro_site_static_publications where site_id=s.id and status<>'applied') or s.state<>'ready' or s.current_publication_id is distinct from p_publication_id then raise exception 'SITE_DOMAIN_NOT_PREPARED';end if;
 select * into p from public.inrcy_pro_site_static_publications where id=p_publication_id and site_id=s.id and account_id=p_account_id and status='applied';
 if not found then raise exception 'SITE_DOMAIN_NOT_PREPARED';end if;
 select * into l from site_admin_pilot.site_static_domain_launches where site_id=s.id and phase<>'cancelled' for update;
 if found then
  if l.actor_id<>p_actor_id or l.account_id<>p_account_id or l.domain<>p_domain or l.initial_publication_id<>p_publication_id or l.mode<>p_mode then raise exception 'SITE_DOMAIN_CONFLICT';end if;
  return l.id;
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('site.domain.'||p_domain,0));
 if exists(select 1 from site_admin_pilot.site_static_domain_launches c where c.domain=p_domain and c.phase<>'cancelled'
    and (c.account_id='636340f6-2017-4b1c-b698-49b3e1c7c482' or c.purchase_claimed or c.ownership_verified_at is not null))
 then raise exception 'SITE_DOMAIN_CONFLICT'; end if;
 if s.domain_state<>'unconfigured' or p.base_url<>s.technical_url or p.indexable or p.domain_launch_id is not null then raise exception 'SITE_DOMAIN_CONFLICT'; end if;
 insert into site_admin_pilot.site_static_domain_launches(account_id,actor_id,site_id,initial_publication_id,project_hash,idempotency_key,domain,public_url,mode,challenge_name,challenge_value)
 values(p_account_id,p_actor_id,s.id,p.id,p.project_hash,p_idempotency_key,p_domain,'https://'||p_domain||'/',p_mode,'_inrcy-verification.'||p_domain,p_challenge_value) returning id into l.id;
 update public.inrcy_pro_site_static_sites set public_domain=p_domain,public_url='https://'||p_domain||'/',domain_state='pending',row_version=row_version+1,updated_at=clock_timestamp() where id=s.id;
 return l.id;
exception when unique_violation then raise exception 'SITE_DOMAIN_CONFLICT';
end;$$;

create or replace function site_admin_pilot.site_static_domain_save(p_account_id uuid,p_actor_id uuid,p_id uuid,p_version integer,p_patch jsonb) returns integer
language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare l site_admin_pilot.site_static_domain_launches%rowtype;k text;
begin
 perform site_admin_pilot.assert_domain_scope(p_account_id,p_actor_id);
 if p_account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid then
  return site_admin_pilot.site_pilot_domain_save(p_account_id,p_actor_id,p_id,p_version,p_patch);
 end if;
 select * into l from site_admin_pilot.site_static_domain_launches where id=p_id and account_id=p_account_id and actor_id=p_actor_id for update;
 if not found or l.version is distinct from p_version or l.phase='cancelled' then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if jsonb_typeof(p_patch) is distinct from 'object' then raise exception 'SITE_DOMAIN_INVALID_REQUEST';end if;
 for k in select jsonb_object_keys(p_patch) loop
  if k not in('phase','safe_status','route_plan','routing_steps','instructions','ownership_verified_at','stage_publication_id','activation_publication_id','stage_verification_hash','verification_hash') then raise exception 'SITE_DOMAIN_INVALID_REQUEST';end if;
 end loop;
 if (p_patch?'route_plan' and jsonb_typeof(p_patch->'route_plan') is distinct from 'object')
    or (p_patch?'routing_steps' and jsonb_typeof(p_patch->'routing_steps') is distinct from 'array')
    or (p_patch?'instructions' and jsonb_typeof(p_patch->'instructions') is distinct from 'array')
 then raise exception 'SITE_DOMAIN_INVALID_REQUEST';end if;
 if l.route_plan is not null and p_patch?'route_plan' and p_patch->'route_plan' is distinct from l.route_plan then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if l.ownership_verified_at is not null and p_patch?'ownership_verified_at' and (p_patch->>'ownership_verified_at')::timestamptz is distinct from l.ownership_verified_at then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if l.ownership_verified_at is null and p_patch->>'ownership_verified_at' is not null then
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('site.domain.'||l.domain,0));
 end if;
 if l.phase='live' and (coalesce(p_patch->>'phase',l.phase)<>'live' or coalesce(p_patch->>'safe_status',l.safe_status)<>'live') then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if p_patch?'phase' and p_patch->>'phase'<>l.phase and not (
   l.phase='prepared' and p_patch->>'phase'='routing_requested'
   or l.phase='routing_requested' and p_patch->>'phase'='routing_verified'
   or l.phase='routing_verified' and p_patch->>'phase'='staging'
   or l.phase='staging' and p_patch->>'phase'='staged'
   or l.phase='staged' and p_patch->>'phase'='activating'
   or l.phase='activating' and p_patch->>'phase'='live') then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 update site_admin_pilot.site_static_domain_launches set
  phase=coalesce(p_patch->>'phase',phase),safe_status=coalesce(p_patch->>'safe_status',safe_status),
  route_plan=case when p_patch?'route_plan' then p_patch->'route_plan' else route_plan end,
  routing_steps=coalesce(p_patch->'routing_steps',routing_steps),instructions=coalesce(p_patch->'instructions',instructions),
  ownership_verified_at=coalesce((p_patch->>'ownership_verified_at')::timestamptz,ownership_verified_at),
  stage_publication_id=coalesce((p_patch->>'stage_publication_id')::uuid,stage_publication_id),
  activation_publication_id=coalesce((p_patch->>'activation_publication_id')::uuid,activation_publication_id),
  stage_verification_hash=coalesce(p_patch->>'stage_verification_hash',stage_verification_hash),
  verification_hash=coalesce(p_patch->>'verification_hash',verification_hash),version=version+1,updated_at=clock_timestamp()
 where id=l.id returning * into l;
 if (l.phase='live') <> (l.safe_status='live') or (l.phase<>'prepared' and (l.ownership_verified_at is null or l.route_plan is null))
    or (l.ownership_verified_at is null and (l.route_plan is not null or l.routing_steps<>'[]'::jsonb or l.instructions<>'[]'::jsonb))
    or (l.activation_publication_id is not null and l.phase<>'live')
    or (l.phase='staged' and l.stage_publication_id is null) then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if l.stage_publication_id is not null and not exists(select 1 from public.inrcy_pro_site_static_publications p where p.id=l.stage_publication_id and p.site_id=l.site_id
  and p.account_id=l.account_id and p.domain_launch_id=l.id and p.project_hash=l.project_hash and p.idempotency_key=l.stage_key and p.base_url=l.public_url and not p.indexable and p.status='applied') then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if l.phase in('activating','live') and (l.stage_publication_id is null or l.stage_verification_hash is null) then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if l.phase='live' then
  if not exists(select 1 from public.inrcy_pro_site_static_publications p join public.inrcy_pro_site_static_sites s on s.current_publication_id=p.id and s.id=l.site_id and s.account_id=l.account_id
   where p.id=l.activation_publication_id and p.site_id=l.site_id and p.account_id=l.account_id and p.domain_launch_id=l.id
   and p.project_hash=l.project_hash and p.idempotency_key=l.activate_key and p.base_url=l.public_url and p.indexable and p.status='applied') then raise exception 'SITE_DOMAIN_CONFLICT';end if;
  update public.inrcy_pro_site_static_sites set domain_state='live',domain_proof_hash=l.verification_hash,row_version=row_version+1,updated_at=clock_timestamp() where id=l.site_id and account_id=l.account_id;
 end if;
 return l.version;
exception when unique_violation then raise exception 'SITE_DOMAIN_CONFLICT';
end;$$;


create or replace function site_admin_pilot.site_static_ssl_guard(p_account_id uuid,p_actor_id uuid,p_launch_id uuid,p_proof jsonb) returns jsonb
language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare l site_admin_pilot.site_static_domain_launches%rowtype;observed timestamptz;
begin
 perform site_admin_pilot.assert_domain_scope(p_account_id,p_actor_id);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into l from site_admin_pilot.site_static_domain_launches where id=p_launch_id and account_id=p_account_id and actor_id=p_actor_id for update;
 if not found or l.phase<>'routing_requested' or l.ownership_verified_at is null or l.route_plan is null
  or p_proof->>'domain' is distinct from l.domain or p_proof->>'routeFingerprint' is distinct from l.route_plan->>'fingerprint'
  or p_proof->>'registeredDomain' is distinct from l.route_plan->>'sslBudgetScope'
  or p_proof->>'ownershipVerified' is distinct from 'true' or p_proof->>'routingVerified' is distinct from 'true'
 then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 observed=(p_proof->>'observedAt')::timestamptz;
 if observed is null or observed<clock_timestamp()-interval '30 seconds' or observed>clock_timestamp()+interval '5 seconds' then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if p_account_id<>'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid then
   if not exists(select 1 from public.inrcy_pro_site_static_sites s where s.id=l.site_id and s.account_id=l.account_id and s.state='ready' and s.current_publication_id=l.initial_publication_id and s.domain_state='pending' and s.public_domain=l.domain) then raise exception 'SITE_DOMAIN_NOT_PREPARED';end if;
 elsif not exists(select 1 from site_admin_pilot.site_static_sites s where s.id=l.site_id and s.account_id=l.account_id and s.state='ready' and s.current_publication_id=l.initial_publication_id) then raise exception 'SITE_DOMAIN_NOT_PREPARED';end if;
 return jsonb_build_object('domain',l.domain,'registeredDomain',l.route_plan->>'sslBudgetScope');
end;$$;


-- Keep the existing global certificate cooldown, attempt accounting and single-use permits.
do $$
declare sig regprocedure; def text; revised text;
begin
 foreach sig in array array['site_admin_pilot.site_static_ssl_finish(uuid,uuid,uuid,uuid,text,bigint,jsonb,text)'::regprocedure,
 'site_admin_pilot.site_static_ssl_observe(uuid,uuid,uuid,jsonb)'::regprocedure] loop
   def=pg_get_functiondef(sig);
   revised=replace(def,'site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id)','site_admin_pilot.assert_domain_scope(p_account_id,p_actor_id)');
   if def=revised then raise exception 'DOMAIN_SSL_BASELINE_CHANGED';end if;
   execute revised;
 end loop;
end;$$;

create function site_admin_pilot.site_static_domain_cancel(p_account_id uuid,p_actor_id uuid,p_id uuid,p_version integer)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare l site_admin_pilot.site_static_domain_launches%rowtype;
begin
 perform site_admin_pilot.assert_domain_scope(p_account_id,p_actor_id);
 select * into l from site_admin_pilot.site_static_domain_launches where id=p_id and account_id=p_account_id and actor_id=p_actor_id for update;
 if not found or l.version is distinct from p_version or l.phase<>'prepared' or l.ownership_verified_at is not null or l.route_plan is not null
   or l.routing_steps<>'[]'::jsonb or exists(select 1 from site_admin_pilot.site_domain_orders o where o.launch_id=l.id and o.phase<>'cancelled')
 then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 update site_admin_pilot.site_static_domain_launches set phase='cancelled',version=version+1,updated_at=clock_timestamp() where id=l.id;
 if p_account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid then
  update site_admin_pilot.site_static_sites set public_domain=null,public_url=null,domain_state='unconfigured',row_version=row_version+1,updated_at=clock_timestamp()
   where id=l.site_id and account_id=p_account_id and public_domain=l.domain and domain_state='pending' and current_publication_id=l.initial_publication_id;
 else
  update public.inrcy_pro_site_static_sites set public_domain=null,public_url=null,domain_state='unconfigured',row_version=row_version+1,updated_at=clock_timestamp()
   where id=l.site_id and account_id=p_account_id and public_domain=l.domain and domain_state='pending' and current_publication_id=l.initial_publication_id;
 end if;
 if not found then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 return true;
end;$$;

revoke all on function site_admin_pilot.site_static_domain_begin(uuid,uuid,uuid,uuid,uuid,text,text,text),site_admin_pilot.site_static_domain_save(uuid,uuid,uuid,integer,jsonb),site_admin_pilot.site_static_domain_cancel(uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function site_admin_pilot.site_static_domain_begin(uuid,uuid,uuid,uuid,uuid,text,text,text),site_admin_pilot.site_static_domain_save(uuid,uuid,uuid,integer,jsonb),site_admin_pilot.site_static_domain_cancel(uuid,uuid,uuid,integer) to service_role;
create function site_admin_pilot.site_domain_owner_ready(p_account_id uuid, p_actor_id uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
 perform site_admin_pilot.assert_domain_scope(p_account_id,p_actor_id);
 return true;
exception when raise_exception or insufficient_privilege then return false;
end;$$;
revoke all on function site_admin_pilot.site_domain_owner_ready(uuid,uuid) from public, anon, authenticated;
grant execute on function site_admin_pilot.site_domain_owner_ready(uuid,uuid) to service_role;
commit;
