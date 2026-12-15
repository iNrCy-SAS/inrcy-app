-- An account can keep client invoicing when its commercial edition changes.
-- Never derive this entitlement from a user role, a plan or the parent account.
create table public.accounting_access_grants (
  account_id uuid primary key references public.inrcy_accounts(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.accounting_access_grants enable row level security;
revoke all on table public.accounting_access_grants from public, anon, authenticated;
grant select, insert, delete on table public.accounting_access_grants to service_role;
comment on table public.accounting_access_grants is 'Explicit access to quotes and customer invoices per establishment. Independent of subscription invoices.';
notify pgrst, 'reload schema';
