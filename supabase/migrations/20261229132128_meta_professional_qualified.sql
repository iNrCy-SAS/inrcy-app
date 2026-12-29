begin;

-- Keep the existing queue, delivery leases, unique keys and RLS.
set local lock_timeout = '3s';
alter table public.meta_conversion_events
  drop constraint meta_conversion_events_name_check,
  add constraint meta_conversion_events_name_check
    check (event_name in ('Lead', 'CompleteRegistration', 'Subscribe', 'ProfessionalQualified'));

create index if not exists loyalty_activity_complete_recent_idx
  on public.loyalty_ledger (created_at, user_id)
  where action_key = 'activity_complete' and source_id = 'once';

-- FROM CURRENT stores the installation instant in the function, not in user data.
-- A deployment never turns old activations into new conversions.
select pg_catalog.set_config('inrcy.qualification_since', now()::text, true);

create or replace function public.enqueue_meta_professional_qualifications()
returns integer
language sql
volatile
security invoker
set search_path = pg_catalog
set inrcy.qualification_since from current
as $$
  with candidates as (
    select l.user_id, l.created_at
    from public.loyalty_ledger as l
    join public.profiles as p on p.user_id = l.user_id
    join public.business_profiles as b on b.user_id = l.user_id
    join public.signup_attributions as a on a.user_id = l.user_id
    where l.action_key = 'activity_complete' and l.source_id = 'once'
      and l.amount > 0 and l.meta->>'origin' = 'activity'
      and l.created_at >= current_setting('inrcy.qualification_since')::timestamptz
      and l.created_at > now() - interval '6 days' and l.created_at <= now()
      and p.role = 'user'
      and a.form_source = 'wordpress-elementor'
      and a.marketing_consent is true
      and a.meta_consent_source = 'complianz_marketing'
      and a.meta_consent_recorded_at <= l.created_at
      and a.meta_match_expires_at > now()
      and nullif(btrim(a.meta_client_user_agent), '') is not null
      -- A signup, a prefilled profile or a client-side award alone is insufficient.
      -- Keep the free-text "autre" category accessible to sole traders.
      and b.sector ~ '^\[\[SECTOR:[a-z_]+\]\][[:space:]]*[^[:space:]]'
      and btrim(split_part(b.sector, ']]', 2)) ~ '[[:alpha:]]'
      and lower(btrim(split_part(b.sector, ']]', 2))) not in
        ('autre', 'test', 'aucun', 'particulier', 'sans activité', 'néant', 'n/a')
      and not exists (
        select 1 from public.meta_conversion_events as e
        where e.user_id = l.user_id and e.event_name = 'ProfessionalQualified'
      )
    order by l.created_at, l.user_id
    limit 10
  ), inserted as (
    insert into public.meta_conversion_events
      (user_id, event_name, event_id, source, occurred_at, next_attempt_at)
    select c.user_id, 'ProfessionalQualified', 'inrcy-professional-qualified-' || c.user_id::text,
           'activity_complete', c.created_at, now()
    from candidates as c
    on conflict (user_id, event_name) do nothing
    returning 1
  )
  select count(*)::integer from inserted;
$$;

revoke all on function public.enqueue_meta_professional_qualifications()
  from public, anon, authenticated;
grant execute on function public.enqueue_meta_professional_qualifications() to service_role;
comment on function public.enqueue_meta_professional_qualifications() is
  'Queues a consented activity configuration signal. Does not verify legal status or transmit profession details.';

commit;
