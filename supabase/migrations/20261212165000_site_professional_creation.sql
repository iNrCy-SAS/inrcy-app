-- Account-scoped authoring storage. The hosting fleet, WordPress pilot and its grants are independent.
BEGIN;
CREATE SCHEMA site_pro_creation;
REVOKE ALL ON SCHEMA site_pro_creation FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA site_pro_creation TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA site_pro_creation REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

CREATE FUNCTION site_pro_creation.member_scope(p_account_id uuid,p_actor_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT p_account_id <> '636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid
   AND EXISTS(SELECT 1 FROM public.inrcy_account_members WHERE account_id=p_account_id AND auth_user_id=p_actor_id AND role IN ('owner','admin','member'));
$$;
CREATE FUNCTION site_pro_creation.assert_member_scope(p_account_id uuid,p_actor_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF site_pro_creation.member_scope(p_account_id,p_actor_id) IS DISTINCT FROM true THEN RAISE EXCEPTION 'SITE_GENERATION_JOURNAL_ACCESS_DENIED'; END IF;
END; $$;

-- The verified owner's establishment contract overrides its legacy default-account contract.
-- Keep recognized commercial plans and historical edition aliases aligned with dashboardEdition.ts.
CREATE FUNCTION site_pro_creation.premium_active(p_account_id uuid,p_actor_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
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
   WHEN plan IN ('premium','inrcy premium','inrcy-premium','inrcy_premium','founder','inrcy founder','inrcy-founder','inrcy_founder') THEN true
   WHEN coalesce(edition,'')<>'' THEN edition IN ('premium','founder')
   ELSE plan IN ('starter','accel','speed') END);
$$;

create or replace function site_pro_creation.site_creation_draft_domain_context_valid(p_value jsonb)returns boolean language sql immutable security invoker set search_path=''as $$
 select case when jsonb_typeof(p_value)='object'then coalesce( p_value-array['version','domain','mode']='{}'::jsonb
  and p_value ?& array['version','domain','mode']and p_value->'version'='1'::jsonb
  and jsonb_typeof(p_value->'domain')='string'and length(p_value->>'domain')<=253
  and p_value->>'domain'~'^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9](?:[a-z0-9-]{0,57}[a-z0-9])?)$'
  and p_value->>'mode'in('existing','choose','ai'),false)else false end;
$$;

create table site_pro_creation.site_creation_drafts(
 id uuid primary key default gen_random_uuid(),
 account_id uuid not null references public.inrcy_accounts(id)on delete restrict,
 actor_id uuid not null references auth.users(id)on delete restrict,
 draft_key uuid not null,prepare_key uuid not null,version integer not null default 1 check(version>0),
 project_serialized text not null check(octet_length(project_serialized)<=500000),
 project_hash text not null check(project_hash~'^[a-f0-9]{64}$'),
 project jsonb not null check(jsonb_typeof(project)='object'),
 domain_context jsonb check(domain_context IS NULL OR site_pro_creation.site_creation_draft_domain_context_valid(domain_context)),
 publication_key uuid not null,publication_expected_version integer check(publication_expected_version>=0 and publication_expected_version<2147483647),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(account_id,draft_key),
 check(project_serialized::jsonb=project and encode(sha256(convert_to(project_serialized,'UTF8')),'hex')=project_hash)
);
create index site_creation_drafts_recent on site_pro_creation.site_creation_drafts(account_id,updated_at desc,id);
create index site_creation_drafts_preparation on site_pro_creation.site_creation_drafts(account_id,prepare_key,updated_at desc,id);
alter table site_pro_creation.site_creation_drafts enable row level security;
revoke all on site_pro_creation.site_creation_drafts from public,anon,authenticated,service_role;
grant select,insert,update on site_pro_creation.site_creation_drafts to service_role;
create function site_pro_creation.site_creation_draft_guard()returns trigger language plpgsql security invoker set search_path=''as $$
begin
 if(new.id,new.account_id,new.actor_id,new.draft_key,new.prepare_key,new.project_serialized,new.project_hash,new.project,new.domain_context,new.publication_key,new.created_at)
  is distinct from(old.id,old.account_id,old.actor_id,old.draft_key,old.prepare_key,old.project_serialized,old.project_hash,old.project,old.domain_context,old.publication_key,old.created_at)
  or new.version<>old.version+1 or old.publication_expected_version is not null or new.publication_expected_version is null
  then raise exception 'SITE_DRAFT_CONFLICT';end if;
 return new;
end;$$;
create trigger site_creation_draft_immutable before update on site_pro_creation.site_creation_drafts for each row execute function site_pro_creation.site_creation_draft_guard();
create function site_pro_creation.site_creation_draft_dto(p_draft site_pro_creation.site_creation_drafts)returns jsonb language sql stable security invoker set search_path=''as $$
 select jsonb_build_object('id',p_draft.id,'draftKey',p_draft.draft_key,'prepareKey',p_draft.prepare_key,'version',p_draft.version,'project',p_draft.project,'projectHash',p_draft.project_hash,
  'domainContext',p_draft.domain_context,'publicationKey',p_draft.publication_key,'publicationExpectedVersion',p_draft.publication_expected_version,'createdAt',p_draft.created_at,'updatedAt',p_draft.updated_at);
$$;

create or replace function site_pro_creation.site_creation_draft_save(p_account_id uuid,p_actor_id uuid,p_draft_key uuid,p_prepare_key uuid,p_expected_draft_version integer,p_project_serialized text,p_project_hash text,p_domain_context jsonb,p_publication_key uuid,p_publication_expected_version integer default null)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare d site_pro_creation.site_creation_drafts%rowtype;project_value jsonb;known_min integer;known_max integer;effective_revision integer;
begin
 perform site_pro_creation.assert_member_scope(p_account_id,p_actor_id);
 if p_draft_key is null or p_prepare_key is null or p_publication_key is null or p_expected_draft_version is null or p_expected_draft_version<0
  or p_project_serialized is null or octet_length(p_project_serialized)>500000 or coalesce(p_project_hash,'')!~'^[a-f0-9]{64}$'
  or encode(sha256(convert_to(p_project_serialized,'UTF8')),'hex')is distinct from p_project_hash
  or p_domain_context is not null and not site_pro_creation.site_creation_draft_domain_context_valid(p_domain_context)
  or p_publication_expected_version is not null and(p_publication_expected_version<0 or p_publication_expected_version>=2147483647)
  then raise exception 'SITE_DRAFT_INVALID_REQUEST';end if;
 begin project_value=p_project_serialized::jsonb;exception when others then raise exception 'SITE_DRAFT_INVALID_REQUEST';end;
 if jsonb_typeof(project_value)is distinct from'object'then raise exception 'SITE_DRAFT_INVALID_REQUEST';end if;
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_DRAFT_ACCESS_DENIED';end if;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id and role in('owner','admin','member')for key share;
 if not found or not site_pro_creation.premium_active(p_account_id,p_actor_id)then raise exception 'SITE_DRAFT_ACCESS_DENIED';end if;
 -- Copies of one WordPress intention inherit its already recorded revision;
 -- this reads saved evidence, never guesses a newer remote revision or zero.
 select min(publication_expected_version),max(publication_expected_version)into known_min,known_max from site_pro_creation.site_creation_drafts
  where account_id=p_account_id and prepare_key=p_prepare_key and publication_key=p_publication_key;
 if known_min is distinct from known_max or known_min is not null and p_publication_expected_version is not null and known_min<>p_publication_expected_version
  then raise exception 'SITE_DRAFT_CONFLICT';end if;
 effective_revision=coalesce(p_publication_expected_version,known_min);
 select * into d from site_pro_creation.site_creation_drafts where account_id=p_account_id and draft_key=p_draft_key for update;
 if found then
  if(d.prepare_key,d.project_serialized,d.project_hash,d.domain_context,d.publication_key)is distinct from(p_prepare_key,p_project_serialized,p_project_hash,p_domain_context,p_publication_key)
   or d.publication_expected_version is not null and p_publication_expected_version is not null and d.publication_expected_version<>p_publication_expected_version
   then raise exception 'SITE_DRAFT_CONFLICT';end if;
  if d.publication_expected_version is null and p_publication_expected_version is not null then
   if d.version is distinct from p_expected_draft_version then raise exception 'SITE_DRAFT_CONFLICT';end if;
   update site_pro_creation.site_creation_drafts set publication_expected_version=p_publication_expected_version,version=version+1,updated_at=clock_timestamp()where id=d.id returning * into d;
  end if;
  return site_pro_creation.site_creation_draft_dto(d);
 end if;
 if p_expected_draft_version<>0 then raise exception 'SITE_DRAFT_CONFLICT';end if;
 insert into site_pro_creation.site_creation_drafts(account_id,actor_id,draft_key,prepare_key,project_serialized,project_hash,project,domain_context,publication_key,publication_expected_version)
  values(p_account_id,p_actor_id,p_draft_key,p_prepare_key,p_project_serialized,p_project_hash,project_value,p_domain_context,p_publication_key,effective_revision)returning * into d;
 return site_pro_creation.site_creation_draft_dto(d);
end;$$;

create table site_pro_creation.site_generation_journals(
 id uuid primary key default gen_random_uuid(),
 account_id uuid not null references public.inrcy_accounts(id) on delete restrict,
 actor_id uuid not null references auth.users(id) on delete restrict,
 draft_key uuid not null,prepare_key uuid not null,publication_key uuid not null,
 operation text not null check(operation in('generate','refine')),
 input_serialized text not null check(octet_length(input_serialized)<=32768),
 input_hash text not null check(input_hash~'^[a-f0-9]{64}$'),dna_revision text not null check(dna_revision~'^[a-f0-9]{64}$'),
 publication_expected_version integer check(publication_expected_version>=0 and publication_expected_version<2147483647),
 status text not null default 'processing' check(status in('processing','completed','known_failed','unknown')),
 worker_id uuid not null,fence bigint not null default 1 check(fence>0),version integer not null default 1 check(version>0),attempt integer not null default 1 check(attempt>0),
 lease_expires_at timestamptz not null,external_started_at timestamptz,provider_started_at timestamptz,provider_deadline_at timestamptz,
 result_serialized text check(octet_length(result_serialized)<=500000),result_hash text check(result_hash~'^[a-f0-9]{64}$'),result jsonb,
 draft_id uuid references site_pro_creation.site_creation_drafts(id) on delete restrict,
 credit_state text not null default 'not_started' check(credit_state in('not_started','not_required','reserved','committed','rolled_back','refunded','unknown')),
 credit_reference text check(length(credit_reference)<=200),credit_receipt_hash text check(credit_receipt_hash~'^[a-f0-9]{64}$'),credit_observed_at timestamptz,credit_reason text check(credit_reason~'^[a-z_]{1,60}$'),
 error_code text check(error_code~'^SITE_[A-Z0-9_]{1,90}$'),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),completed_at timestamptz,
 unique(account_id,draft_key),
 check(encode(sha256(convert_to(input_serialized,'UTF8')),'hex')=input_hash),
 check((result_serialized is null and result_hash is null and result is null)or(result_serialized is not null and result_hash is not null and result is not null and jsonb_typeof(result)='object'and result_serialized::jsonb=result and encode(sha256(convert_to(result_serialized,'UTF8')),'hex')=result_hash)),
 check(status<>'completed'or(draft_id is not null and result is not null)),
 check(status<>'known_failed'or(result is null and credit_state in('not_started','not_required','rolled_back','refunded'))),
 check(provider_started_at is null or(external_started_at is not null and provider_deadline_at is not null))
);
create unique index site_generation_journals_one_active on site_pro_creation.site_generation_journals(account_id)where status in('processing','unknown');
create index site_generation_journals_recent on site_pro_creation.site_generation_journals(account_id,created_at desc,id);
alter table site_pro_creation.site_generation_journals enable row level security;
revoke all on site_pro_creation.site_generation_journals from public,anon,authenticated,service_role;
grant select,insert,update on site_pro_creation.site_generation_journals to service_role;
create function site_pro_creation.site_generation_journal_guard()returns trigger language plpgsql security invoker set search_path=''as $$
begin
 if(new.id,new.account_id,new.actor_id,new.draft_key,new.prepare_key,new.publication_key,new.operation,new.input_serialized,new.input_hash,new.dna_revision,new.publication_expected_version,new.worker_id,new.created_at)
  is distinct from(old.id,old.account_id,old.actor_id,old.draft_key,old.prepare_key,old.publication_key,old.operation,old.input_serialized,old.input_hash,old.dna_revision,old.publication_expected_version,old.worker_id,old.created_at)
  or new.version<>old.version+1 or new.fence<old.fence
  or old.result_serialized is not null and(new.result_serialized,new.result_hash,new.result)is distinct from(old.result_serialized,old.result_hash,old.result)
  or old.external_started_at is not null and new.external_started_at is distinct from old.external_started_at
  or old.provider_started_at is not null and(new.provider_started_at,new.provider_deadline_at)is distinct from(old.provider_started_at,old.provider_deadline_at)
  or old.credit_reference is not null and new.credit_reference is distinct from old.credit_reference
  or old.status='completed'and(new.status,new.draft_id)is distinct from(old.status,old.draft_id)
  then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 return new;
end;$$;
create trigger site_generation_journal_immutable before update on site_pro_creation.site_generation_journals for each row execute function site_pro_creation.site_generation_journal_guard();
create function site_pro_creation.site_generation_journal_dto(j site_pro_creation.site_generation_journals)returns jsonb language sql stable security invoker set search_path=''as $$
 with effective as(select case when j.status='processing'and j.lease_expires_at<=statement_timestamp()then case when j.external_started_at is null then'known_failed'else'unknown'end else j.status end state)
 select jsonb_build_object('status',e.state,'version',j.version,
  'recovery',jsonb_build_object('version',1,'operation',j.operation,'draftKey',j.draft_key,'prepareKey',j.prepare_key,'publicationKey',j.publication_key,'expectedDraftVersion',0,'inputHash',j.input_hash,'dnaRevision',j.dna_revision,'publicationExpectedVersion',j.publication_expected_version),
  'resultAvailable',j.result is not null,'projectHash',j.result_hash,
  'stagedProject',case when j.draft_id is null then j.result else null end,
  'draft',(select site_pro_creation.site_creation_draft_dto(d)from site_pro_creation.site_creation_drafts d where d.id=j.draft_id),
  'errorCode',coalesce(j.error_code,case when e.state='unknown'then'SITE_GENERATION_JOURNAL_UNKNOWN'when e.state='known_failed'then'SITE_GENERATION_JOURNAL_NOT_STARTED'else null end),
  'retryAllowed',false,'newAttemptAllowed',e.state='known_failed'and j.credit_state in('not_started','not_required','rolled_back','refunded'),
  'reconcileAllowed',j.result is not null and j.draft_id is null and(j.status='unknown'or j.lease_expires_at<=statement_timestamp())and coalesce(j.error_code,'')<>'SITE_DRAFT_CONFLICT'and site_pro_creation.premium_active(j.account_id,j.actor_id),
  'abandonAllowed',j.result is null and e.state='unknown'and j.lease_expires_at<=statement_timestamp()and coalesce(j.provider_deadline_at,j.lease_expires_at)<=statement_timestamp()and site_pro_creation.premium_active(j.account_id,j.actor_id),
  'leaseExpiresAt',j.lease_expires_at,'creditState',j.credit_state)from effective e;
$$;
create function site_pro_creation.site_generation_journal_begin(p_account_id uuid,p_actor_id uuid,p_recovery jsonb,p_input_serialized text,p_worker_id uuid,p_lease_seconds integer default 300)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare j site_pro_creation.site_generation_journals%rowtype;a site_pro_creation.site_generation_journals%rowtype;r jsonb;input_value jsonb;dk uuid;pk uuid;pub uuid;rev integer;v_now timestamptz=clock_timestamp();
begin
 perform site_pro_creation.assert_member_scope(p_account_id,p_actor_id);
 if p_worker_id is null or p_lease_seconds is null or p_lease_seconds<60 or p_lease_seconds>600 or p_input_serialized is null or octet_length(p_input_serialized)>32768
  or jsonb_typeof(p_recovery)is distinct from'object'or p_recovery-array['version','operation','draftKey','prepareKey','publicationKey','expectedDraftVersion','inputHash','dnaRevision','publicationExpectedVersion']<>'{}'::jsonb
  or not(p_recovery ?&array['version','operation','draftKey','prepareKey','publicationKey','expectedDraftVersion','inputHash','dnaRevision','publicationExpectedVersion'])
  or p_recovery->'version'is distinct from'1'::jsonb or p_recovery->'expectedDraftVersion'is distinct from'0'::jsonb or coalesce(p_recovery->>'operation','')not in('generate','refine')
  or coalesce(p_recovery->>'inputHash','')!~'^[a-f0-9]{64}$'or coalesce(p_recovery->>'dnaRevision','')!~'^[a-f0-9]{64}$'
  or encode(sha256(convert_to(p_input_serialized,'UTF8')),'hex')is distinct from p_recovery->>'inputHash'then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end if;
 begin dk=(p_recovery->>'draftKey')::uuid;pk=(p_recovery->>'prepareKey')::uuid;pub=(p_recovery->>'publicationKey')::uuid;rev=(p_recovery->>'publicationExpectedVersion')::integer;input_value=p_input_serialized::jsonb;
 exception when others then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end;
 if dk is null or pk is null or pub is null or rev is not null and(rev<0 or rev>=2147483647)
  or jsonb_typeof(input_value)is distinct from'object'or input_value->>'accountId'is distinct from p_account_id::text
  or input_value->>'operation'is distinct from p_recovery->>'operation'or input_value->>'dnaRevision'is distinct from p_recovery->>'dnaRevision'or input_value->'version'is distinct from'1'::jsonb
  then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end if;
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_GENERATION_JOURNAL_ACCESS_DENIED';end if;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id and role in('owner','admin','member')for key share;
 if not found or not site_pro_creation.premium_active(p_account_id,p_actor_id)then raise exception 'SITE_GENERATION_JOURNAL_ACCESS_DENIED';end if;
 -- An unstarted claim can expire safely. Once the first external operation was
 -- admitted, only receipt/result reconciliation can release the active guard.
 update site_pro_creation.site_generation_journals set status=case when external_started_at is null then'known_failed'else'unknown'end,
  error_code=case when external_started_at is null then'SITE_GENERATION_JOURNAL_NOT_STARTED'else'SITE_GENERATION_JOURNAL_UNKNOWN'end,version=version+1,updated_at=v_now
  where account_id=p_account_id and status='processing'and lease_expires_at<=v_now;
 select * into j from site_pro_creation.site_generation_journals where account_id=p_account_id and draft_key=dk for update;
 if found then
  if(j.prepare_key,j.publication_key,j.operation,j.input_hash,j.dna_revision,j.publication_expected_version)is distinct from(pk,pub,p_recovery->>'operation',p_recovery->>'inputHash',p_recovery->>'dnaRevision',rev)
   then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
  return jsonb_build_object('claimed',false,'blockedByOther',false,'snapshot',site_pro_creation.site_generation_journal_dto(j));
 end if;
 select * into a from site_pro_creation.site_generation_journals where account_id=p_account_id and status in('processing','unknown')for update;
 if found then return jsonb_build_object('claimed',false,'blockedByOther',true,'snapshot',site_pro_creation.site_generation_journal_dto(a));end if;
 if exists(select 1 from site_pro_creation.site_creation_drafts where account_id=p_account_id and draft_key=dk)
  then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 insert into site_pro_creation.site_generation_journals(account_id,actor_id,draft_key,prepare_key,publication_key,operation,input_serialized,input_hash,dna_revision,publication_expected_version,worker_id,lease_expires_at)
  values(p_account_id,p_actor_id,dk,pk,pub,p_recovery->>'operation',p_input_serialized,p_recovery->>'inputHash',p_recovery->>'dnaRevision',rev,p_worker_id,v_now+make_interval(secs=>p_lease_seconds))returning * into j;
 return jsonb_build_object('claimed',true,'blockedByOther',false,'snapshot',site_pro_creation.site_generation_journal_dto(j),'lease',jsonb_build_object('journalId',j.id,'accountId',j.account_id,'draftKey',j.draft_key,'workerId',j.worker_id,'fence',j.fence,'version',j.version,'attempt',j.attempt));
end;$$;
create function site_pro_creation.site_generation_journal_abandon_claim(p_account_id uuid,p_actor_id uuid,p_draft_key uuid,p_expected_version integer)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare j site_pro_creation.site_generation_journals%rowtype;v_now timestamptz=clock_timestamp();
begin
 perform site_pro_creation.assert_member_scope(p_account_id,p_actor_id);
 perform 1 from public.inrcy_accounts where id=p_account_id for update;
 if not site_pro_creation.premium_active(p_account_id,p_actor_id)then raise exception 'SITE_GENERATION_JOURNAL_ACCESS_DENIED';end if;
 select * into j from site_pro_creation.site_generation_journals where account_id=p_account_id and draft_key=p_draft_key for update;
 if not found or j.version is distinct from p_expected_version or j.result is not null or j.status not in('processing','unknown')or j.lease_expires_at>v_now or coalesce(j.provider_deadline_at,j.lease_expires_at)>v_now then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 -- Fence first. A late model result can no longer race a quota refund.
 update site_pro_creation.site_generation_journals set status='unknown',error_code='SITE_GENERATION_JOURNAL_ABANDONING',fence=fence+1,version=version+1,updated_at=v_now where id=j.id returning * into j;
 return jsonb_build_object('snapshot',site_pro_creation.site_generation_journal_dto(j),'lease',jsonb_build_object('journalId',j.id,'accountId',j.account_id,'draftKey',j.draft_key,'workerId',j.worker_id,'fence',j.fence,'version',j.version,'attempt',j.attempt),'creditProof',jsonb_build_object('state',j.credit_state,'reference',j.credit_reference,'proofHash',j.credit_receipt_hash,'reason',j.credit_reason));
end;$$;
create function site_pro_creation.site_generation_journal_step(p_account_id uuid,p_draft_key uuid,p_worker_id uuid,p_fence bigint,p_expected_version integer,p_event text,p_payload jsonb default '{}'::jsonb)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare j site_pro_creation.site_generation_journals%rowtype;v_now timestamptz=clock_timestamp();serialized text;v_result_hash text;credit text;
begin
 perform 1 from public.inrcy_accounts where id=p_account_id for update;
 select * into j from site_pro_creation.site_generation_journals where account_id=p_account_id and draft_key=p_draft_key for update;
 if not found or(j.worker_id,j.fence)is distinct from(p_worker_id,p_fence)or j.version is distinct from p_expected_version or jsonb_typeof(p_payload)is distinct from'object'then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 if j.status='completed'then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 if coalesce(p_event,'')not in('external_started','provider_started','credit_observed','result_saved','known_failed','unknown')then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end if;
 if p_event in('external_started','provider_started')and(j.status<>'processing'or j.lease_expires_at<=v_now)then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 if p_event in('external_started','provider_started') and not site_pro_creation.premium_active(j.account_id,j.actor_id)
   then raise exception 'SITE_GENERATION_JOURNAL_ACCESS_DENIED';end if;
 if p_event='external_started'then
  if j.external_started_at is not null then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
  update site_pro_creation.site_generation_journals set external_started_at=v_now,credit_state='unknown',version=version+1,updated_at=v_now where id=j.id returning * into j;
 elsif p_event='provider_started'then
  if j.external_started_at is null or j.provider_started_at is not null or j.credit_state not in('reserved','not_required')then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
  update site_pro_creation.site_generation_journals set provider_started_at=v_now,provider_deadline_at=v_now+interval '10 minutes',version=version+1,updated_at=v_now where id=j.id returning * into j;
 elsif p_event='credit_observed'then
  credit=p_payload->>'state';
  if coalesce(credit,'')not in('not_required','reserved','committed','rolled_back','refunded','unknown')or coalesce(p_payload->>'proofHash','')!~'^[a-f0-9]{64}$'
   or j.external_started_at is null or length(coalesce(p_payload->>'reference',''))>200 or j.credit_reference is not null and j.credit_reference is distinct from p_payload->>'reference'
   then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end if;
  if j.credit_state='committed'and credit not in('committed','refunded')or j.credit_state in('rolled_back','refunded')and credit<>j.credit_state then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
  if coalesce(p_payload->>'reason','')!~'^[a-z_]{1,60}$'then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end if;
  update site_pro_creation.site_generation_journals set credit_state=credit,credit_reference=coalesce(credit_reference,p_payload->>'reference'),credit_receipt_hash=p_payload->>'proofHash',credit_reason=p_payload->>'reason',credit_observed_at=v_now,version=version+1,updated_at=v_now where id=j.id returning * into j;
 elsif p_event='result_saved'then
  serialized=p_payload->>'projectSerialized';v_result_hash=p_payload->>'projectHash';
  if j.status not in('processing','unknown')or j.provider_started_at is null or serialized is null or octet_length(serialized)>500000
   or coalesce(v_result_hash,'')!~'^[a-f0-9]{64}$'or encode(sha256(convert_to(serialized,'UTF8')),'hex')<>v_result_hash then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end if;
  if j.result_hash is not null and(j.result_hash,j.result_serialized)is distinct from(v_result_hash,serialized)then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
  begin if jsonb_typeof(serialized::jsonb)is distinct from'object'then raise exception 'INVALID';end if;exception when others then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end;
  update site_pro_creation.site_generation_journals set result_serialized=serialized,result_hash=v_result_hash,result=serialized::jsonb,version=version+1,updated_at=v_now where id=j.id returning * into j;
 else
  if j.status='completed'or j.result is not null and p_event='known_failed'or coalesce(p_payload->>'errorCode','')!~'^SITE_[A-Z0-9_]{1,90}$'then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
  if p_event='known_failed'and(j.credit_state not in('not_started','not_required','rolled_back','refunded')or j.provider_started_at is not null and p_payload->'definitiveFailure'is distinct from'true'::jsonb)
   then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
  update site_pro_creation.site_generation_journals set status=p_event,error_code=p_payload->>'errorCode',version=version+1,updated_at=v_now where id=j.id returning * into j;
 end if;
 return jsonb_build_object('snapshot',site_pro_creation.site_generation_journal_dto(j),'lease',jsonb_build_object('journalId',j.id,'accountId',j.account_id,'draftKey',j.draft_key,'workerId',j.worker_id,'fence',j.fence,'version',j.version,'attempt',j.attempt));
end;$$;
create function site_pro_creation.site_generation_journal_complete(p_account_id uuid,p_actor_id uuid,p_draft_key uuid,p_input_hash text,p_expected_version integer)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare j site_pro_creation.site_generation_journals%rowtype;d jsonb;failure text;
begin
 perform site_pro_creation.assert_member_scope(p_account_id,p_actor_id);
 perform 1 from public.inrcy_accounts where id=p_account_id for update;
 if not exists(select 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id and role in('owner','admin','member'))then raise exception 'SITE_GENERATION_JOURNAL_ACCESS_DENIED';end if;
 select * into j from site_pro_creation.site_generation_journals where account_id=p_account_id and draft_key=p_draft_key for update;
 if not found or j.input_hash is distinct from p_input_hash then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 if j.status='completed'then return site_pro_creation.site_generation_journal_dto(j);end if;
 if j.version is distinct from p_expected_version or j.result is null or j.status not in('processing','unknown')then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 if j.credit_receipt_hash is null or not(j.credit_state in('committed','not_required')or j.credit_state='rolled_back'and j.credit_reason='reservation_expired')then raise exception 'SITE_GENERATION_JOURNAL_CREDIT_UNSETTLED';end if;
 begin
  d=site_pro_creation.site_creation_draft_save(j.account_id,p_actor_id,j.draft_key,j.prepare_key,0,j.result_serialized,j.result_hash,null,j.publication_key,j.publication_expected_version);
 exception when raise_exception then
  get stacked diagnostics failure=MESSAGE_TEXT;
  if failure not in('SITE_DRAFT_ACCESS_DENIED','SITE_DRAFT_CONFLICT')then raise;end if;
  update site_pro_creation.site_generation_journals set status='unknown',error_code=failure,version=version+1,updated_at=clock_timestamp()where id=j.id returning * into j;
  return site_pro_creation.site_generation_journal_dto(j);
 end;
 update site_pro_creation.site_generation_journals set status='completed',draft_id=(d->>'id')::uuid,error_code=null,version=version+1,completed_at=clock_timestamp(),updated_at=clock_timestamp()where id=j.id returning * into j;
 return site_pro_creation.site_generation_journal_dto(j);
end;$$;
create function site_pro_creation.site_generation_journal_read(p_account_id uuid,p_actor_id uuid,p_draft_key uuid default null)returns jsonb language plpgsql stable security invoker set search_path=''as $$
declare j site_pro_creation.site_generation_journals%rowtype;
begin
 perform site_pro_creation.assert_member_scope(p_account_id,p_actor_id);
 if not exists(select 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id and role in('owner','admin','member'))then raise exception 'SITE_GENERATION_JOURNAL_ACCESS_DENIED';end if;
 select * into j from site_pro_creation.site_generation_journals where account_id=p_account_id and(p_draft_key is null or draft_key=p_draft_key)order by created_at desc,id desc limit 1;
 if not found then return null;end if;return site_pro_creation.site_generation_journal_dto(j)||jsonb_build_object('reconcileAllowed',j.result is not null and j.draft_id is null and(j.status='unknown'or j.lease_expires_at<=statement_timestamp())and coalesce(j.error_code,'')<>'SITE_DRAFT_CONFLICT'and site_pro_creation.premium_active(j.account_id,p_actor_id),'abandonAllowed',j.result is null and j.external_started_at is not null and j.status in('processing','unknown')and j.lease_expires_at<=statement_timestamp()and coalesce(j.provider_deadline_at,j.lease_expires_at)<=statement_timestamp()and site_pro_creation.premium_active(j.account_id,p_actor_id));
end;$$;
-- Conservation-only peek for the already admitted server worker. Browser APIs
-- never accept or return worker/fence. This survives later membership revocation.
create function site_pro_creation.site_generation_journal_peek(p_account_id uuid,p_draft_key uuid,p_worker_id uuid,p_fence bigint)returns jsonb language plpgsql stable security invoker set search_path=''as $$
declare j site_pro_creation.site_generation_journals%rowtype;
begin
 select * into j from site_pro_creation.site_generation_journals where account_id=p_account_id and draft_key=p_draft_key and worker_id=p_worker_id and fence=p_fence;
 if not found then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 return jsonb_build_object('snapshot',site_pro_creation.site_generation_journal_dto(j),'lease',jsonb_build_object('journalId',j.id,'accountId',j.account_id,'draftKey',j.draft_key,'workerId',j.worker_id,'fence',j.fence,'version',j.version,'attempt',j.attempt));
end;$$;
create function site_pro_creation.site_generation_journal_resolve(p_account_id uuid,p_actor_id uuid,p_draft_key uuid,p_expected_version integer,p_abandon boolean,p_credit_proof jsonb)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare j site_pro_creation.site_generation_journals%rowtype;credit text;v_now timestamptz=clock_timestamp();
begin
 perform site_pro_creation.assert_member_scope(p_account_id,p_actor_id);
 perform 1 from public.inrcy_accounts where id=p_account_id for update;
 if not site_pro_creation.premium_active(p_account_id,p_actor_id)then raise exception 'SITE_GENERATION_JOURNAL_ACCESS_DENIED';end if;
 select * into j from site_pro_creation.site_generation_journals where account_id=p_account_id and draft_key=p_draft_key for update;
 if not found or j.version is distinct from p_expected_version then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 if j.status='completed'then return site_pro_creation.site_generation_journal_dto(j);end if;
 if j.result is not null then return site_pro_creation.site_generation_journal_complete(p_account_id,p_actor_id,p_draft_key,j.input_hash,j.version);end if;
 credit=p_credit_proof->>'state';
 if not coalesce(p_abandon,false)or j.error_code is distinct from'SITE_GENERATION_JOURNAL_ABANDONING'or j.lease_expires_at>v_now or coalesce(j.provider_deadline_at,j.lease_expires_at)>v_now
  or coalesce(credit,'')not in('not_required','rolled_back','refunded')or coalesce(p_credit_proof->>'proofHash','')!~'^[a-f0-9]{64}$'
  or(j.credit_state,j.credit_reference,j.credit_receipt_hash,j.credit_reason)is distinct from(credit,p_credit_proof->>'reference',p_credit_proof->>'proofHash',p_credit_proof->>'reason')then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 update site_pro_creation.site_generation_journals set status='known_failed',credit_state=credit,credit_receipt_hash=p_credit_proof->>'proofHash',credit_observed_at=v_now,
  error_code='SITE_GENERATION_JOURNAL_ABANDONED',fence=fence+1,version=version+1,updated_at=v_now where id=j.id returning * into j;
 return site_pro_creation.site_generation_journal_dto(j);
end;$$;

CREATE TABLE site_pro_creation.site_generation_pipeline_runs (
 journal_id uuid NOT NULL REFERENCES site_pro_creation.site_generation_journals(id) ON DELETE RESTRICT,
 attempt integer NOT NULL CHECK(attempt>0), account_id uuid NOT NULL REFERENCES public.inrcy_accounts(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id), worker_id uuid NOT NULL, fence bigint NOT NULL CHECK(fence>0),
 input_hash text NOT NULL CHECK(input_hash~'^[a-f0-9]{64}$'),
 plan_serialized text NOT NULL CHECK(octet_length(plan_serialized)<=32768), plan_hash text NOT NULL CHECK(plan_hash~'^[a-f0-9]{64}$'),
 plan jsonb NOT NULL CHECK(jsonb_typeof(plan)='object'),
 max_calls integer NOT NULL DEFAULT 4 CHECK(max_calls=4),
 max_reserved_output_tokens integer NOT NULL DEFAULT 54000 CHECK(max_reserved_output_tokens=54000),
 max_duration_seconds integer NOT NULL DEFAULT 240 CHECK(max_duration_seconds=240),
 calls integer NOT NULL DEFAULT 0 CHECK(calls BETWEEN 0 AND 4),
 reserved_output_tokens integer NOT NULL DEFAULT 0 CHECK(reserved_output_tokens BETWEEN 0 AND 54000),
 repair_used boolean NOT NULL DEFAULT false,
 started_at timestamptz NOT NULL, deadline_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
 PRIMARY KEY(journal_id,attempt),
 CHECK(plan_serialized::jsonb=plan AND encode(sha256(convert_to(plan_serialized,'UTF8')),'hex')=plan_hash),
 CHECK(deadline_at>started_at AND deadline_at<=started_at+interval '240 seconds')
);
CREATE TABLE site_pro_creation.site_generation_pipeline_steps (
 journal_id uuid NOT NULL, attempt integer NOT NULL, stage text NOT NULL CHECK(stage IN('direction','writing','seo')),
 generation smallint NOT NULL CHECK(generation IN(0,1)), repair boolean NOT NULL CHECK(repair=(generation=1)),
 context_hash text NOT NULL CHECK(context_hash~'^[a-f0-9]{64}$'), request_hash text NOT NULL CHECK(request_hash~'^[a-f0-9]{64}$'),
 model text NOT NULL, output_tokens integer NOT NULL CHECK(output_tokens BETWEEN 1 AND 18000),
 timeout_ms integer NOT NULL CHECK(timeout_ms BETWEEN 1 AND 110000),
 state text NOT NULL CHECK(state IN('started','completed','invalid','unknown')),
 output_serialized text CHECK(octet_length(output_serialized)<=500000), output_hash text CHECK(output_hash~'^[a-f0-9]{64}$'), output jsonb,
 error_code text CHECK(error_code~'^SITE_[A-Z0-9_]{1,90}$'),
 started_at timestamptz NOT NULL, settled_at timestamptz,
 PRIMARY KEY(journal_id,attempt,stage,generation),
 FOREIGN KEY(journal_id,attempt) REFERENCES site_pro_creation.site_generation_pipeline_runs(journal_id,attempt) ON DELETE RESTRICT,
 CHECK((stage='direction' AND model IN('anthropic/claude-sonnet-5.5','anthropic/claude-opus-5.5')) OR(stage='writing' AND model='anthropic/claude-opus-5.5') OR(stage='seo' AND model IN('openai/gpt-6.2-sol','openai/gpt-6.1-sol'))),
 CHECK((state='started')=(settled_at IS NULL)),
 CHECK((state IN('invalid','unknown'))=(error_code IS NOT NULL)),
 CHECK((state='completed')=(output_serialized IS NOT NULL AND output_hash IS NOT NULL AND output IS NOT NULL)),
 CHECK((output_serialized IS NULL AND output_hash IS NULL AND output IS NULL) OR(output_serialized IS NOT NULL AND output_hash IS NOT NULL AND output IS NOT NULL AND jsonb_typeof(output)='object' AND output_serialized::jsonb=output AND encode(sha256(convert_to(output_serialized,'UTF8')),'hex')=output_hash))
);
CREATE INDEX site_generation_pipeline_steps_recent ON site_pro_creation.site_generation_pipeline_steps(journal_id,attempt,started_at);
ALTER TABLE site_pro_creation.site_generation_pipeline_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_pro_creation.site_generation_pipeline_steps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON site_pro_creation.site_generation_pipeline_runs,site_pro_creation.site_generation_pipeline_steps FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON site_pro_creation.site_generation_pipeline_runs,site_pro_creation.site_generation_pipeline_steps TO service_role;

CREATE OR REPLACE FUNCTION site_pro_creation.site_generation_pipeline_validate_plan(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE item jsonb; page jsonb; seen text[]='{}'; prior integer=0; position integer; total integer=0; name text; permitted text[];
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p-array['version','scope','pageIds','stages']<>'{}'::jsonb
  OR NOT(p ?&array['version','scope','pageIds','stages']) OR p->'version' IS DISTINCT FROM '1'::jsonb
  OR coalesce(p->>'scope','') NOT IN('fresh','design','text','seo','mixed')
  OR jsonb_typeof(p->'pageIds') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'pageIds') NOT BETWEEN 3 AND 8
  OR p->'pageIds'->>0 IS DISTINCT FROM 'home' OR p->'pageIds'->>(jsonb_array_length(p->'pageIds')-1) IS DISTINCT FROM 'contact'
  OR NOT(p->'pageIds' ? 'services') OR jsonb_typeof(p->'stages') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'stages') NOT BETWEEN 1 AND 3
  THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
 FOR page IN SELECT value FROM jsonb_array_elements(p->'pageIds') LOOP
  IF jsonb_typeof(page) IS DISTINCT FROM 'string' OR(page#>>'{}') NOT IN('home','services','service2','service3','area','about','approach','faq','contact') OR(page#>>'{}')=ANY(seen)
   THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  seen=array_append(seen,page#>>'{}');
 END LOOP;
 IF p->>'scope'='fresh' AND jsonb_array_length(p->'stages')<>3 THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
 IF p->>'scope' IN('design','text','seo') AND(p->'stages'->0->>'stage' IS DISTINCT FROM CASE p->>'scope' WHEN 'design' THEN 'direction' WHEN 'text' THEN 'writing' ELSE 'seo' END OR jsonb_array_length(p->'stages')<>1)
  OR p->>'scope'='mixed' AND jsonb_array_length(p->'stages')<2 THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p->'stages') LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR item-array['stage','model','maxOutputTokens','timeoutMs']<>'{}'::jsonb OR NOT(item ?&array['stage','model','maxOutputTokens','timeoutMs'])
   OR jsonb_typeof(item->'maxOutputTokens') IS DISTINCT FROM 'number' OR coalesce(item->>'maxOutputTokens','')!~'^[1-9][0-9]{0,5}$'
   OR jsonb_typeof(item->'timeoutMs') IS DISTINCT FROM 'number' OR coalesce(item->>'timeoutMs','')!~'^[1-9][0-9]{0,5}$'
   THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  name=item->>'stage'; position=array_position(array['direction','writing','seo'],name);
  permitted=CASE name WHEN 'direction' THEN ARRAY['anthropic/claude-sonnet-5.5','anthropic/claude-opus-5.5'] WHEN 'writing' THEN ARRAY['anthropic/claude-opus-5.5'] WHEN 'seo' THEN ARRAY['openai/gpt-6.2-sol','openai/gpt-6.1-sol'] END;
  IF position IS NULL OR position<=prior OR coalesce((item->>'model')=ANY(permitted),false) IS NOT TRUE OR(item->>'timeoutMs')::integer>110000 OR(item->>'maxOutputTokens')::integer>18000
   THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  prior=position; total=total+(item->>'maxOutputTokens')::integer;
 END LOOP;
 IF total>54000 THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
END;$$;

-- Short transaction locks only. A model call is never made while these locks
-- are held. Expired leases may read/conserve an admitted output, not begin work.
CREATE FUNCTION site_pro_creation.site_generation_pipeline_parent(p_account_id uuid,p_actor_id uuid,p_journal_id uuid,p_attempt integer,p_worker_id uuid,p_fence bigint,p_input_hash text)
RETURNS site_pro_creation.site_generation_journals LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE j site_pro_creation.site_generation_journals%ROWTYPE;
BEGIN
 IF p_journal_id IS NULL OR p_attempt IS NULL OR p_attempt<1 OR p_worker_id IS NULL OR p_fence IS NULL OR p_fence<1 OR coalesce(p_input_hash,'')!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
 PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_ACCESS_DENIED'; END IF;
 -- A fenced worker can conserve a response for a request it already sent. New dispatch rechecks the contract below.
 SELECT * INTO j FROM site_pro_creation.site_generation_journals WHERE id=p_journal_id FOR UPDATE;
 IF NOT FOUND OR(j.account_id,j.actor_id,j.attempt,j.worker_id,j.fence,j.input_hash) IS DISTINCT FROM(p_account_id,p_actor_id,p_attempt,p_worker_id,p_fence,p_input_hash) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 RETURN j;
END;$$;

CREATE FUNCTION site_pro_creation.site_generation_pipeline_run_dto(r site_pro_creation.site_generation_pipeline_runs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('planHash',r.plan_hash,'startedAt',r.started_at,'deadlineAt',r.deadline_at,'calls',r.calls,'reservedOutputTokens',r.reserved_output_tokens,'repairUsed',r.repair_used);
$$;
CREATE FUNCTION site_pro_creation.site_generation_pipeline_step_dto(s site_pro_creation.site_generation_pipeline_steps) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE WHEN s.journal_id IS NULL THEN NULL ELSE jsonb_build_object('stage',s.stage,'generation',s.generation,'state',s.state,'contextHash',s.context_hash,'requestHash',s.request_hash,'model',s.model,'outputSerialized',s.output_serialized,'outputHash',s.output_hash,'errorCode',s.error_code) END;
$$;

CREATE FUNCTION site_pro_creation.site_generation_pipeline_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='site_generation_pipeline_runs' THEN
  IF(NEW.journal_id,NEW.attempt,NEW.account_id,NEW.actor_id,NEW.worker_id,NEW.fence,NEW.input_hash,NEW.plan_serialized,NEW.plan_hash,NEW.plan,NEW.max_calls,NEW.max_reserved_output_tokens,NEW.max_duration_seconds,NEW.started_at,NEW.deadline_at)
   IS DISTINCT FROM(OLD.journal_id,OLD.attempt,OLD.account_id,OLD.actor_id,OLD.worker_id,OLD.fence,OLD.input_hash,OLD.plan_serialized,OLD.plan_hash,OLD.plan,OLD.max_calls,OLD.max_reserved_output_tokens,OLD.max_duration_seconds,OLD.started_at,OLD.deadline_at)
   OR NEW.calls<OLD.calls OR NEW.calls>OLD.calls+1 OR NEW.reserved_output_tokens<OLD.reserved_output_tokens OR OLD.repair_used AND NOT NEW.repair_used
   THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 ELSE
  IF(NEW.journal_id,NEW.attempt,NEW.stage,NEW.generation,NEW.repair,NEW.context_hash,NEW.request_hash,NEW.model,NEW.output_tokens,NEW.timeout_ms,NEW.started_at)
   IS DISTINCT FROM(OLD.journal_id,OLD.attempt,OLD.stage,OLD.generation,OLD.repair,OLD.context_hash,OLD.request_hash,OLD.model,OLD.output_tokens,OLD.timeout_ms,OLD.started_at)
   OR OLD.state<>'started' OR NEW.state NOT IN('completed','invalid','unknown') THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 END IF;
 RETURN NEW;
END;$$;
CREATE TRIGGER site_generation_pipeline_run_immutable BEFORE UPDATE ON site_pro_creation.site_generation_pipeline_runs FOR EACH ROW EXECUTE FUNCTION site_pro_creation.site_generation_pipeline_guard();
CREATE TRIGGER site_generation_pipeline_step_immutable BEFORE UPDATE ON site_pro_creation.site_generation_pipeline_steps FOR EACH ROW EXECUTE FUNCTION site_pro_creation.site_generation_pipeline_guard();

CREATE FUNCTION site_pro_creation.site_generation_pipeline_open(p_account_id uuid,p_actor_id uuid,p_journal_id uuid,p_attempt integer,p_worker_id uuid,p_fence bigint,p_input_hash text,p_plan_serialized text,p_plan_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE j site_pro_creation.site_generation_journals%ROWTYPE;r site_pro_creation.site_generation_pipeline_runs%ROWTYPE;plan_value jsonb;v_now timestamptz=clock_timestamp();
BEGIN
 j=site_pro_creation.site_generation_pipeline_parent(p_account_id,p_actor_id,p_journal_id,p_attempt,p_worker_id,p_fence,p_input_hash);
 IF p_plan_serialized IS NULL OR octet_length(p_plan_serialized)>32768 OR coalesce(p_plan_hash,'')!~'^[a-f0-9]{64}$' OR encode(sha256(convert_to(p_plan_serialized,'UTF8')),'hex') IS DISTINCT FROM p_plan_hash THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
 BEGIN plan_value=p_plan_serialized::jsonb; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END;
 PERFORM site_pro_creation.site_generation_pipeline_validate_plan(plan_value);
 -- The immutable parent operation determines which kind of plan may be opened.
 IF (j.operation='generate' AND plan_value->>'scope' IS DISTINCT FROM 'fresh')
  OR (j.operation='refine' AND plan_value->>'scope' NOT IN('design','text','seo','mixed'))
  THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 SELECT * INTO r FROM site_pro_creation.site_generation_pipeline_runs WHERE journal_id=p_journal_id AND attempt=p_attempt FOR UPDATE;
 IF FOUND THEN
  IF(r.account_id,r.actor_id,r.worker_id,r.fence,r.input_hash,r.plan_serialized,r.plan_hash) IS DISTINCT FROM(p_account_id,p_actor_id,p_worker_id,p_fence,p_input_hash,p_plan_serialized,p_plan_hash) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 ELSE
  IF NOT site_pro_creation.premium_active(p_account_id,p_actor_id) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_ACCESS_DENIED'; END IF;
  IF j.status<>'processing' OR j.lease_expires_at<=v_now OR j.credit_state NOT IN('reserved','not_required') OR j.result_serialized IS NOT NULL OR j.provider_deadline_at IS NOT NULL AND j.provider_deadline_at<=v_now
   THEN RETURN jsonb_build_object('run',NULL,'stage',NULL,'dispatchAllowed',false); END IF;
  INSERT INTO site_pro_creation.site_generation_pipeline_runs(journal_id,attempt,account_id,actor_id,worker_id,fence,input_hash,plan_serialized,plan_hash,plan,started_at,deadline_at,updated_at)
   VALUES(p_journal_id,p_attempt,p_account_id,p_actor_id,p_worker_id,p_fence,p_input_hash,p_plan_serialized,p_plan_hash,plan_value,v_now,least(v_now+interval '240 seconds',j.lease_expires_at,coalesce(j.provider_deadline_at,v_now+interval '240 seconds')),v_now) RETURNING * INTO r;
 END IF;
 RETURN jsonb_build_object('run',site_pro_creation.site_generation_pipeline_run_dto(r),'stage',NULL,'dispatchAllowed',false);
END;$$;

CREATE FUNCTION site_pro_creation.site_generation_pipeline_stage(p_account_id uuid,p_actor_id uuid,p_journal_id uuid,p_attempt integer,p_worker_id uuid,p_fence bigint,p_input_hash text,p_plan_hash text,p_stage text,p_event text,p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE j site_pro_creation.site_generation_journals%ROWTYPE;r site_pro_creation.site_generation_pipeline_runs%ROWTYPE;s site_pro_creation.site_generation_pipeline_steps%ROWTYPE;
 stage_plan jsonb; predecessor jsonb; prior_step site_pro_creation.site_generation_pipeline_steps%ROWTYPE;v_now timestamptz=clock_timestamp();tokens integer;timeout_value integer;repair_value boolean;new_generation integer=0;serialized text;output_value jsonb;safe_error text;
BEGIN
 j=site_pro_creation.site_generation_pipeline_parent(p_account_id,p_actor_id,p_journal_id,p_attempt,p_worker_id,p_fence,p_input_hash);
 IF coalesce(p_stage,'') NOT IN('direction','writing','seo') OR coalesce(p_event,'') NOT IN('read','begin','complete','invalid','unknown') OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text)>2097152 THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
 SELECT * INTO r FROM site_pro_creation.site_generation_pipeline_runs WHERE journal_id=p_journal_id AND attempt=p_attempt FOR UPDATE;
 IF NOT FOUND OR(r.account_id,r.actor_id,r.worker_id,r.fence,r.input_hash,r.plan_hash) IS DISTINCT FROM(p_account_id,p_actor_id,p_worker_id,p_fence,p_input_hash,p_plan_hash) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 SELECT value INTO stage_plan FROM jsonb_array_elements(r.plan->'stages') WHERE value->>'stage'=p_stage;
 IF stage_plan IS NULL THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 SELECT * INTO s FROM site_pro_creation.site_generation_pipeline_steps WHERE journal_id=p_journal_id AND attempt=p_attempt AND stage=p_stage ORDER BY generation DESC LIMIT 1 FOR UPDATE;
 IF p_event='read' THEN
  IF p_payload<>'{}'::jsonb THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  RETURN jsonb_build_object('run',site_pro_creation.site_generation_pipeline_run_dto(r),'stage',site_pro_creation.site_generation_pipeline_step_dto(s),'dispatchAllowed',false);
 END IF;
 IF coalesce(p_payload->>'contextHash','')!~'^[a-f0-9]{64}$' OR coalesce(p_payload->>'requestHash','')!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
 IF p_event='begin' THEN
  IF NOT site_pro_creation.premium_active(p_account_id,p_actor_id) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_ACCESS_DENIED'; END IF;
  IF p_payload-array['contextHash','requestHash','model','outputTokens','timeoutMs','repair']<>'{}'::jsonb OR NOT(p_payload ?&array['contextHash','requestHash','model','outputTokens','timeoutMs','repair'])
   OR jsonb_typeof(p_payload->'outputTokens') IS DISTINCT FROM 'number' OR coalesce(p_payload->>'outputTokens','')!~'^[1-9][0-9]{0,5}$'
   OR jsonb_typeof(p_payload->'timeoutMs') IS DISTINCT FROM 'number' OR coalesce(p_payload->>'timeoutMs','')!~'^[1-9][0-9]{0,5}$'
   OR p_payload->>'model' IS DISTINCT FROM stage_plan->>'model' OR p_payload->'repair' NOT IN('true'::jsonb,'false'::jsonb) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  tokens=(p_payload->>'outputTokens')::integer;timeout_value=(p_payload->>'timeoutMs')::integer;repair_value=(p_payload->>'repair')::boolean;
  IF tokens>(stage_plan->>'maxOutputTokens')::integer OR timeout_value>(stage_plan->>'timeoutMs')::integer OR timeout_value>110000 THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  IF s.journal_id IS NOT NULL THEN
   IF s.context_hash IS DISTINCT FROM p_payload->>'contextHash' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
   IF s.state<>'invalid' OR s.request_hash=p_payload->>'requestHash' THEN
    IF(s.request_hash,s.model,s.output_tokens,s.timeout_ms,s.repair) IS DISTINCT FROM(p_payload->>'requestHash',p_payload->>'model',tokens,timeout_value,repair_value) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
    RETURN jsonb_build_object('run',site_pro_creation.site_generation_pipeline_run_dto(r),'stage',site_pro_creation.site_generation_pipeline_step_dto(s),'dispatchAllowed',false);
   END IF;
   IF s.generation<>0 OR NOT repair_value OR r.repair_used THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
   new_generation=1;
  ELSIF repair_value THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
  IF j.status<>'processing' OR j.lease_expires_at<=v_now OR j.credit_state NOT IN('reserved','not_required') OR j.result_serialized IS NOT NULL OR r.deadline_at<=v_now OR v_now+make_interval(secs=>timeout_value/1000.0)>r.deadline_at OR j.provider_deadline_at IS NOT NULL AND j.provider_deadline_at<=v_now
   THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
  IF r.calls>=r.max_calls OR r.reserved_output_tokens+tokens>r.max_reserved_output_tokens OR EXISTS(SELECT 1 FROM site_pro_creation.site_generation_pipeline_steps WHERE journal_id=p_journal_id AND attempt=p_attempt AND state IN('started','unknown')) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
  FOR predecessor IN SELECT value FROM jsonb_array_elements(r.plan->'stages') LOOP
   EXIT WHEN predecessor->>'stage'=p_stage;
   SELECT * INTO prior_step FROM site_pro_creation.site_generation_pipeline_steps WHERE journal_id=p_journal_id AND attempt=p_attempt AND stage=predecessor->>'stage' ORDER BY generation DESC LIMIT 1;
   IF NOT FOUND OR prior_step.state<>'completed' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
  END LOOP;
  UPDATE site_pro_creation.site_generation_pipeline_runs SET calls=calls+1,reserved_output_tokens=reserved_output_tokens+tokens,repair_used=repair_used OR repair_value,updated_at=v_now WHERE journal_id=p_journal_id AND attempt=p_attempt RETURNING * INTO r;
  INSERT INTO site_pro_creation.site_generation_pipeline_steps(journal_id,attempt,stage,generation,repair,context_hash,request_hash,model,output_tokens,timeout_ms,state,started_at)
   VALUES(p_journal_id,p_attempt,p_stage,new_generation,repair_value,p_payload->>'contextHash',p_payload->>'requestHash',p_payload->>'model',tokens,timeout_value,'started',v_now) RETURNING * INTO s;
  RETURN jsonb_build_object('run',site_pro_creation.site_generation_pipeline_run_dto(r),'stage',site_pro_creation.site_generation_pipeline_step_dto(s),'dispatchAllowed',true);
 END IF;
 IF s.journal_id IS NULL OR(s.context_hash,s.request_hash) IS DISTINCT FROM(p_payload->>'contextHash',p_payload->>'requestHash') THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 IF p_event='complete' THEN
  -- The final checkpoint and its canonical parent project are one transaction.
  IF p_stage = r.plan->'stages'->-1->>'stage' THEN
   IF jsonb_typeof(p_payload->'projectSerialized') IS DISTINCT FROM 'string' OR jsonb_typeof(p_payload->'projectHash') IS DISTINCT FROM 'string'
    THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
   IF octet_length(p_payload->>'projectSerialized') > 500000 OR coalesce(p_payload->>'projectHash','') !~ '^[a-f0-9]{64}$'
    OR encode(sha256(convert_to(p_payload->>'projectSerialized','UTF8')),'hex') IS DISTINCT FROM p_payload->>'projectHash'
    THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
   output_value = (p_payload->>'projectSerialized')::jsonb;
   IF output_value->'publicationAllowed' IS DISTINCT FROM 'false'::jsonb OR jsonb_typeof(output_value->'pages') IS DISTINCT FROM 'array'
    OR (SELECT jsonb_agg(page->'id' ORDER BY ord) FROM jsonb_array_elements(output_value->'pages') WITH ORDINALITY AS entries(page,ord)) IS DISTINCT FROM r.plan->'pageIds'
    THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
   IF j.result_serialized IS NULL THEN
    IF j.credit_state NOT IN('reserved','not_required') THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
    PERFORM site_pro_creation.site_generation_journal_step(p_account_id,j.draft_key,p_worker_id,p_fence,j.version,'result_saved',
     jsonb_build_object('projectSerialized',p_payload->>'projectSerialized','projectHash',p_payload->>'projectHash'));
   ELSIF (j.result_serialized,j.result_hash) IS DISTINCT FROM(p_payload->>'projectSerialized',p_payload->>'projectHash') THEN
    RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT';
   END IF;
   p_payload = p_payload - ARRAY['projectSerialized','projectHash'];
  END IF;
  IF p_payload-array['contextHash','requestHash','outputSerialized','outputHash']<>'{}'::jsonb OR NOT(p_payload ?&array['contextHash','requestHash','outputSerialized','outputHash']) OR jsonb_typeof(p_payload->'outputSerialized') IS DISTINCT FROM 'string' OR coalesce(p_payload->>'outputHash','')!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  serialized=p_payload->>'outputSerialized';
  IF octet_length(serialized)>500000 OR encode(sha256(convert_to(serialized,'UTF8')),'hex') IS DISTINCT FROM p_payload->>'outputHash' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  BEGIN output_value=serialized::jsonb;EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST';END;
  IF jsonb_typeof(output_value) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  IF s.state='completed' THEN
   IF(s.output_serialized,s.output_hash) IS DISTINCT FROM(serialized,p_payload->>'outputHash') THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
  ELSE
   IF s.state<>'started' OR j.status NOT IN('processing','unknown') THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
   UPDATE site_pro_creation.site_generation_pipeline_steps SET state='completed',output_serialized=serialized,output_hash=p_payload->>'outputHash',output=output_value,settled_at=v_now WHERE journal_id=p_journal_id AND attempt=p_attempt AND stage=p_stage AND generation=s.generation RETURNING * INTO s;
  END IF;
 ELSE
  IF p_payload-array['contextHash','requestHash','errorCode']<>'{}'::jsonb OR NOT(p_payload ?&array['contextHash','requestHash','errorCode']) OR coalesce(p_payload->>'errorCode','')!~'^SITE_[A-Z0-9_]{1,90}$' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  safe_error=p_payload->>'errorCode';
  IF s.state=p_event THEN
   IF s.error_code IS DISTINCT FROM safe_error THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
  ELSE
   IF s.state<>'started' OR j.status NOT IN('processing','unknown') THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
   UPDATE site_pro_creation.site_generation_pipeline_steps SET state=p_event,error_code=safe_error,settled_at=v_now WHERE journal_id=p_journal_id AND attempt=p_attempt AND stage=p_stage AND generation=s.generation RETURNING * INTO s;
  END IF;
 END IF;
 RETURN jsonb_build_object('run',site_pro_creation.site_generation_pipeline_run_dto(r),'stage',site_pro_creation.site_generation_pipeline_step_dto(s),'dispatchAllowed',false);
END;$$;


CREATE TABLE site_pro_creation.site_account_bases (
  account_id uuid PRIMARY KEY REFERENCES public.inrcy_accounts(id) ON DELETE RESTRICT,
  source_kind text NOT NULL CHECK (source_kind IN ('generation','import','existing')),
  source_key text,
  project_id text CHECK (length(project_id) BETWEEN 1 AND 120),
  allowed_pages integer CHECK (allowed_pages BETWEEN 1 AND 9),
  extension_journal uuid, extension_pages integer CHECK (extension_pages IN (4,6,8)),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((source_kind='existing' AND source_key IS NULL AND project_id IS NOT NULL)
     OR (source_kind='import' AND source_key ~ '^[0-9a-f]{64}$' AND source_key IS NOT NULL AND project_id IS NOT NULL)
     OR (source_kind='generation' AND source_key IS NOT NULL))
);
ALTER TABLE site_pro_creation.site_account_bases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON site_pro_creation.site_account_bases FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE(source_kind,source_key,project_id,allowed_pages,extension_journal,extension_pages) ON site_pro_creation.site_account_bases TO service_role;


CREATE FUNCTION site_pro_creation.assert_stored_base(p_account_id uuid,p_project_id text,p_import_hash text,p_pages integer)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE b site_pro_creation.site_account_bases;
BEGIN
  SELECT * INTO b FROM site_pro_creation.site_account_bases WHERE account_id=p_account_id;
  IF NOT FOUND OR b.project_id IS NULL OR b.project_id IS DISTINCT FROM p_project_id
    OR p_pages IS NULL OR b.allowed_pages IS DISTINCT FROM p_pages
    OR (b.source_kind='import' AND b.source_key IS DISTINCT FROM p_import_hash)
    OR (b.source_kind<>'import' AND p_import_hash IS NOT NULL)
    THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
  RETURN true;
END; $$;

CREATE FUNCTION site_pro_creation.site_base_project_assert(p_account_id uuid,p_actor_id uuid,p_project_id text,p_import_hash text,p_pages integer)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  PERFORM site_pro_creation.assert_member_scope(p_account_id,p_actor_id);
  RETURN site_pro_creation.assert_stored_base(p_account_id,p_project_id,p_import_hash,p_pages);
END; $$;

CREATE FUNCTION site_pro_creation.site_base_import_claim(p_account_id uuid,p_actor_id uuid,p_source_hash text,p_candidate_id text,p_pages integer,p_existing_only boolean)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE b site_pro_creation.site_account_bases;
BEGIN
  PERFORM site_pro_creation.assert_member_scope(p_account_id,p_actor_id);
  IF NOT site_pro_creation.premium_active(p_account_id,p_actor_id) THEN RAISE EXCEPTION 'SITE_GENERATION_JOURNAL_ACCESS_DENIED'; END IF;
  IF p_pages IS NULL OR p_pages NOT BETWEEN 3 AND 8 OR p_source_hash IS NULL OR p_source_hash !~ '^[a-f0-9]{64}$' OR p_candidate_id IS NULL OR p_candidate_id !~ '^import-[a-f0-9]{32}$'
    THEN RAISE EXCEPTION 'SITE_INVALID_REQUEST'; END IF;
  PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
  IF p_existing_only IS NULL THEN RAISE EXCEPTION 'SITE_INVALID_REQUEST'; END IF;
  IF p_existing_only AND NOT EXISTS(SELECT 1 FROM site_pro_creation.site_account_bases WHERE account_id=p_account_id) THEN RETURN NULL; END IF;
  INSERT INTO site_pro_creation.site_account_bases(account_id,source_kind,source_key,project_id,allowed_pages)
    VALUES(p_account_id,'import',p_source_hash,p_candidate_id,p_pages) ON CONFLICT(account_id) DO NOTHING;
  SELECT * INTO STRICT b FROM site_pro_creation.site_account_bases WHERE account_id=p_account_id;
  IF b.source_kind='generation' AND b.project_id IS NULL AND EXISTS(SELECT 1 FROM site_pro_creation.site_generation_journals j
    WHERE j.id::text=b.source_key AND j.account_id=p_account_id AND j.status='known_failed' AND j.result IS NULL AND j.credit_state IN('not_started','not_required','rolled_back','refunded')) THEN
    IF p_existing_only THEN RETURN NULL; END IF;
    UPDATE site_pro_creation.site_account_bases SET source_kind='import',source_key=p_source_hash,project_id=p_candidate_id,allowed_pages=p_pages WHERE account_id=p_account_id;
    RETURN p_candidate_id;
  END IF;
  IF b.source_kind<>'import' OR b.source_key IS DISTINCT FROM p_source_hash OR b.allowed_pages IS DISTINCT FROM p_pages THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
  RETURN b.project_id;
END; $$;

-- A redesign/extension starts from a snapshot previously accepted on this account.
CREATE FUNCTION site_pro_creation.site_base_revision_authorize(p_account_id uuid,p_actor_id uuid,p_journal_id uuid,p_project_id text,p_source_hash text,p_pages integer)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  PERFORM site_pro_creation.assert_member_scope(p_account_id,p_actor_id);
  IF p_pages IS NULL OR p_pages NOT IN(4,6,8) OR NOT EXISTS(
    SELECT 1 FROM site_pro_creation.site_generation_journals WHERE account_id=p_account_id AND actor_id=p_actor_id AND id=p_journal_id AND operation='refine'
    AND status='processing' AND input_serialized::jsonb->>'sourceProjectHash'=p_source_hash AND external_started_at IS NULL)
    THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
  IF NOT EXISTS(SELECT 1 FROM site_pro_creation.site_creation_drafts WHERE account_id=p_account_id AND project_hash=p_source_hash AND project->>'id'=p_project_id)
    AND NOT EXISTS(SELECT 1 FROM site_pro_creation.site_generation_journals WHERE account_id=p_account_id AND result_hash=p_source_hash AND result->>'id'=p_project_id)
    THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
  UPDATE site_pro_creation.site_account_bases SET extension_journal=p_journal_id,extension_pages=p_pages WHERE account_id=p_account_id AND project_id=p_project_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
  RETURN true;
END; $$;

-- The external_started transaction precedes both credit reservation and calls to a model.
CREATE FUNCTION site_pro_creation.site_base_generation_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE b site_pro_creation.site_account_bases;
BEGIN
  IF OLD.external_started_at IS NULL AND NEW.external_started_at IS NOT NULL AND NEW.operation='generate' THEN
    PERFORM 1 FROM public.inrcy_accounts WHERE id=NEW.account_id FOR UPDATE;
    INSERT INTO site_pro_creation.site_account_bases(account_id,source_kind,source_key)
      VALUES(NEW.account_id,'generation',NEW.id::text) ON CONFLICT(account_id) DO NOTHING;
    SELECT * INTO STRICT b FROM site_pro_creation.site_account_bases WHERE account_id=NEW.account_id FOR UPDATE;
    IF b.source_kind<>'generation' OR b.project_id IS NOT NULL THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
    IF b.source_key<>NEW.id::text THEN
      IF NOT EXISTS(SELECT 1 FROM site_pro_creation.site_generation_journals j WHERE j.id::text=b.source_key
         AND j.account_id=NEW.account_id AND j.status='known_failed' AND j.result IS NULL AND j.credit_state IN('not_started','not_required','rolled_back','refunded'))
        THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
      UPDATE site_pro_creation.site_account_bases SET source_key=NEW.id::text WHERE account_id=NEW.account_id;
    END IF;
  END IF;
  IF OLD.result IS NULL AND NEW.result IS NOT NULL THEN
    IF NEW.operation='generate' THEN
      UPDATE site_pro_creation.site_account_bases SET project_id=NEW.result->>'id',allowed_pages=jsonb_array_length(NEW.result->'pages')
        WHERE account_id=NEW.account_id AND source_kind='generation' AND source_key=NEW.id::text AND project_id IS NULL;
    ELSE
      UPDATE site_pro_creation.site_account_bases SET allowed_pages=extension_pages,extension_journal=NULL,extension_pages=NULL
        WHERE account_id=NEW.account_id AND project_id=NEW.result->>'id' AND extension_journal=NEW.id AND extension_pages=jsonb_array_length(NEW.result->'pages');
    END IF;
    PERFORM site_pro_creation.assert_stored_base(NEW.account_id,NEW.result->>'id',NEW.result#>>'{importSource,sourceHash}',jsonb_array_length(NEW.result->'pages'));
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER site_base_generation_guard BEFORE UPDATE OF external_started_at,result ON site_pro_creation.site_generation_journals
FOR EACH ROW EXECUTE FUNCTION site_pro_creation.site_base_generation_guard();

CREATE FUNCTION site_pro_creation.site_base_snapshot_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.project IS NOT DISTINCT FROM OLD.project THEN RETURN NEW; END IF;
  PERFORM site_pro_creation.site_base_project_assert(NEW.account_id,NEW.actor_id,NEW.project->>'id',NEW.project#>>'{importSource,sourceHash}',jsonb_array_length(NEW.project->'pages'));
  RETURN NEW;
END; $$;
CREATE TRIGGER site_base_draft BEFORE INSERT OR UPDATE OF project ON site_pro_creation.site_creation_drafts FOR EACH ROW EXECUTE FUNCTION site_pro_creation.site_base_snapshot_guard();

CREATE OR REPLACE FUNCTION site_pro_creation.site_creation_draft_read(p_account_id uuid,p_actor_id uuid,p_draft_key uuid DEFAULT NULL,p_prepare_key uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE d site_pro_creation.site_creation_drafts;
BEGIN
  PERFORM site_pro_creation.assert_member_scope(p_account_id,p_actor_id);
  IF NOT EXISTS(SELECT 1 FROM public.inrcy_account_members WHERE account_id=p_account_id AND auth_user_id=p_actor_id AND role IN('owner','admin','member'))
    THEN RAISE EXCEPTION 'SITE_DRAFT_ACCESS_DENIED'; END IF;
  SELECT * INTO d FROM site_pro_creation.site_creation_drafts WHERE account_id=p_account_id
    AND (p_draft_key IS NULL OR draft_key=p_draft_key) AND (p_prepare_key IS NULL OR prepare_key=p_prepare_key)
    AND (p_draft_key IS NOT NULL OR p_prepare_key IS NOT NULL OR project->>'id'=(SELECT b.project_id FROM site_pro_creation.site_account_bases b WHERE b.account_id=p_account_id))
    ORDER BY updated_at DESC,id DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN site_pro_creation.site_creation_draft_dto(d);
END; $$;

-- Only these account/lease-scoped entry points are exposed to PostgREST on its existing public schema.
-- Worker-only operations require the journal's account, opaque worker ID, attempt/fence and version.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA site_pro_creation FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA site_pro_creation TO service_role;
CREATE FUNCTION public.inrcy_pro_site_creation_draft_read(p_account_id uuid,p_actor_id uuid,p_draft_key uuid DEFAULT NULL,p_prepare_key uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.site_creation_draft_read(p_account_id,p_actor_id,p_draft_key,p_prepare_key);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_creation_draft_read(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_creation_draft_read(uuid,uuid,uuid,uuid) TO service_role;
CREATE FUNCTION public.inrcy_pro_site_creation_draft_save(p_account_id uuid,p_actor_id uuid,p_draft_key uuid,p_prepare_key uuid,p_expected_draft_version integer,p_project_serialized text,p_project_hash text,p_domain_context jsonb,p_publication_key uuid,p_publication_expected_version integer default null) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.site_creation_draft_save(p_account_id,p_actor_id,p_draft_key,p_prepare_key,p_expected_draft_version,p_project_serialized,p_project_hash,p_domain_context,p_publication_key,p_publication_expected_version);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_creation_draft_save(uuid,uuid,uuid,uuid,integer,text,text,jsonb,uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_creation_draft_save(uuid,uuid,uuid,uuid,integer,text,text,jsonb,uuid,integer) TO service_role;
CREATE FUNCTION public.inrcy_pro_site_generation_journal_begin(p_account_id uuid,p_actor_id uuid,p_recovery jsonb,p_input_serialized text,p_worker_id uuid,p_lease_seconds integer default 300) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.site_generation_journal_begin(p_account_id,p_actor_id,p_recovery,p_input_serialized,p_worker_id,p_lease_seconds);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_generation_journal_begin(uuid,uuid,jsonb,text,uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_generation_journal_begin(uuid,uuid,jsonb,text,uuid,integer) TO service_role;
CREATE FUNCTION public.inrcy_pro_site_generation_journal_step(p_account_id uuid,p_draft_key uuid,p_worker_id uuid,p_fence bigint,p_expected_version integer,p_event text,p_payload jsonb default '{}'::jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.site_generation_journal_step(p_account_id,p_draft_key,p_worker_id,p_fence,p_expected_version,p_event,p_payload);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_generation_journal_step(uuid,uuid,uuid,bigint,integer,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_generation_journal_step(uuid,uuid,uuid,bigint,integer,text,jsonb) TO service_role;
CREATE FUNCTION public.inrcy_pro_site_generation_journal_read(p_account_id uuid,p_actor_id uuid,p_draft_key uuid default null) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.site_generation_journal_read(p_account_id,p_actor_id,p_draft_key);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_generation_journal_read(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_generation_journal_read(uuid,uuid,uuid) TO service_role;
CREATE FUNCTION public.inrcy_pro_site_generation_journal_peek(p_account_id uuid,p_draft_key uuid,p_worker_id uuid,p_fence bigint) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.site_generation_journal_peek(p_account_id,p_draft_key,p_worker_id,p_fence);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_generation_journal_peek(uuid,uuid,uuid,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_generation_journal_peek(uuid,uuid,uuid,bigint) TO service_role;
CREATE FUNCTION public.inrcy_pro_site_generation_journal_abandon_claim(p_account_id uuid,p_actor_id uuid,p_draft_key uuid,p_expected_version integer) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.site_generation_journal_abandon_claim(p_account_id,p_actor_id,p_draft_key,p_expected_version);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_generation_journal_abandon_claim(uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_generation_journal_abandon_claim(uuid,uuid,uuid,integer) TO service_role;
CREATE FUNCTION public.inrcy_pro_site_generation_journal_resolve(p_account_id uuid,p_actor_id uuid,p_draft_key uuid,p_expected_version integer,p_abandon boolean,p_credit_proof jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.site_generation_journal_resolve(p_account_id,p_actor_id,p_draft_key,p_expected_version,p_abandon,p_credit_proof);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_generation_journal_resolve(uuid,uuid,uuid,integer,boolean,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_generation_journal_resolve(uuid,uuid,uuid,integer,boolean,jsonb) TO service_role;
CREATE FUNCTION public.inrcy_pro_site_generation_journal_complete(p_account_id uuid,p_actor_id uuid,p_draft_key uuid,p_input_hash text,p_expected_version integer) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.site_generation_journal_complete(p_account_id,p_actor_id,p_draft_key,p_input_hash,p_expected_version);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_generation_journal_complete(uuid,uuid,uuid,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_generation_journal_complete(uuid,uuid,uuid,text,integer) TO service_role;
CREATE FUNCTION public.inrcy_pro_site_generation_pipeline_open(p_account_id uuid,p_actor_id uuid,p_journal_id uuid,p_attempt integer,p_worker_id uuid,p_fence bigint,p_input_hash text,p_plan_serialized text,p_plan_hash text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.site_generation_pipeline_open(p_account_id,p_actor_id,p_journal_id,p_attempt,p_worker_id,p_fence,p_input_hash,p_plan_serialized,p_plan_hash);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_generation_pipeline_open(uuid,uuid,uuid,integer,uuid,bigint,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_generation_pipeline_open(uuid,uuid,uuid,integer,uuid,bigint,text,text,text) TO service_role;
CREATE FUNCTION public.inrcy_pro_site_generation_pipeline_stage(p_account_id uuid,p_actor_id uuid,p_journal_id uuid,p_attempt integer,p_worker_id uuid,p_fence bigint,p_input_hash text,p_plan_hash text,p_stage text,p_event text,p_payload jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.site_generation_pipeline_stage(p_account_id,p_actor_id,p_journal_id,p_attempt,p_worker_id,p_fence,p_input_hash,p_plan_hash,p_stage,p_event,p_payload);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_generation_pipeline_stage(uuid,uuid,uuid,integer,uuid,bigint,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_generation_pipeline_stage(uuid,uuid,uuid,integer,uuid,bigint,text,text,text,text,jsonb) TO service_role;
CREATE FUNCTION public.inrcy_pro_site_base_import_claim(p_account_id uuid,p_actor_id uuid,p_source_hash text,p_candidate_id text,p_pages integer,p_existing_only boolean) RETURNS text LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.site_base_import_claim(p_account_id,p_actor_id,p_source_hash,p_candidate_id,p_pages,p_existing_only);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_base_import_claim(uuid,uuid,text,text,integer,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_base_import_claim(uuid,uuid,text,text,integer,boolean) TO service_role;
CREATE FUNCTION public.inrcy_pro_site_base_project_assert(p_account_id uuid,p_actor_id uuid,p_project_id text,p_import_hash text,p_pages integer) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.site_base_project_assert(p_account_id,p_actor_id,p_project_id,p_import_hash,p_pages);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_base_project_assert(uuid,uuid,text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_base_project_assert(uuid,uuid,text,text,integer) TO service_role;
CREATE FUNCTION public.inrcy_pro_site_base_revision_authorize(p_account_id uuid,p_actor_id uuid,p_journal_id uuid,p_project_id text,p_source_hash text,p_pages integer) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.site_base_revision_authorize(p_account_id,p_actor_id,p_journal_id,p_project_id,p_source_hash,p_pages);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_base_revision_authorize(uuid,uuid,uuid,text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_base_revision_authorize(uuid,uuid,uuid,text,text,integer) TO service_role;
CREATE FUNCTION public.inrcy_pro_site_creation_ready(p_account_id uuid,p_actor_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.premium_active(p_account_id,p_actor_id);
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_creation_ready(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_creation_ready(uuid,uuid) TO service_role;
COMMIT;
