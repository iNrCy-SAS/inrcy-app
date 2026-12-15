-- The browser also accesses doc_saves directly. Keep the existing membership
-- policies and require the specific grant on every read or write.
create or replace function private.can_use_accounting(p_account_id text)
returns boolean language sql stable security definer set search_path = ''
as $$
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
                 s.status='trialing' and coalesce(s.trial_end_at, s.start_date + interval '21 days') > now()
               ) end
  );
$$;
revoke all on function private.can_use_accounting(text) from public, anon;
grant execute on function private.can_use_accounting(text) to authenticated;

create policy doc_saves_require_grant on public.doc_saves as restrictive for all to authenticated
  using (private.can_use_accounting(user_id::text))
  with check (private.can_use_accounting(user_id::text));
create policy invoice_allocations_require_grant on public.invoice_number_allocations as restrictive for all to authenticated
  using (private.can_use_accounting(user_id::text))
  with check (private.can_use_accounting(user_id::text));
create policy invoice_sequences_require_grant on public.invoice_number_sequences as restrictive for all to authenticated
  using (private.can_use_accounting(user_id::text))
  with check (private.can_use_accounting(user_id::text));

-- The mail bucket is shared. Only the two client document folders are gated.
create policy commercial_mail_require_grant on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'inrbox_attachments'
    or name !~* '^[^/]+/(devis|factures?)/'
    or private.can_use_accounting(split_part(name, '/', 1)))
  with check (bucket_id <> 'inrbox_attachments'
    or name !~* '^[^/]+/(devis|factures?)/'
    or private.can_use_accounting(split_part(name, '/', 1)));

-- This definer runs outside RLS. Check the actual document owner and keep
-- allocation idempotent and scoped to the same establishment.
CREATE OR REPLACE FUNCTION private.allocate_invoice_number(p_doc_save_id uuid)
 RETURNS TABLE(number text, year integer, seq integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_doc public.doc_saves%rowtype;
  v_payload jsonb;
  v_invoice_date date;
  v_year integer;
  v_seq integer;
  v_number text;
begin
  if v_user_id is null then
    raise exception 'Utilisateur non authentifié.';
  end if;

  select ds.*
    into v_doc
  from public.doc_saves as ds
  where ds.id = p_doc_save_id
    and private.can_use_accounting(ds.user_id::text)
    and ds.type = 'facture'
  for update;

  if not found then
    raise exception 'Facture introuvable.';
  end if;

  v_user_id := v_doc.user_id;
  v_payload := coalesce(v_doc.payload, '{}'::jsonb);

  select ina.number, ina.year, ina.seq
    into v_number, v_year, v_seq
  from public.invoice_number_allocations as ina
  where ina.doc_save_id = p_doc_save_id
    and ina.user_id = v_user_id
  limit 1;

  if v_number is not null then
    number := v_number;
    year := v_year;
    seq := v_seq;
    return next;
    return;
  end if;

  if coalesce((v_payload ->> 'isFinalized')::boolean, false)
     and nullif(trim(coalesce(v_payload ->> 'number', '')), '') is not null then
    number := trim(v_payload ->> 'number');
    year := coalesce(nullif(v_payload ->> 'officialSequenceYear', '')::integer, extract(year from now())::integer);
    seq := nullif(v_payload ->> 'officialSequenceValue', '')::integer;
    return next;
    return;
  end if;

  if coalesce(v_payload ->> 'invoiceDate', '') ~ '^\d{4}-\d{2}-\d{2}$' then
    v_invoice_date := (v_payload ->> 'invoiceDate')::date;
  else
    v_invoice_date := current_date;
  end if;

  v_year := extract(year from v_invoice_date)::integer;

  insert into public.invoice_number_sequences as ins (user_id, year, last_seq)
  values (v_user_id, v_year, 1)
  on conflict on constraint invoice_number_sequences_user_year_uniq
  do update set
    last_seq = ins.last_seq + 1,
    updated_at = now()
  returning last_seq into v_seq;

  v_number := 'FAC-' || to_char(v_invoice_date, 'YYYYMMDD') || '-' || lpad(v_seq::text, 4, '0');

  insert into public.invoice_number_allocations as ina (user_id, doc_save_id, year, seq, number)
  values (v_user_id, p_doc_save_id, v_year, v_seq, v_number);

  number := v_number;
  year := v_year;
  seq := v_seq;
  return next;
end;
$function$;
