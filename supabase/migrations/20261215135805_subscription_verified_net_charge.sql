alter table public.subscriptions add column billing_charge_net_eur numeric(12,2) check(billing_charge_net_eur>=0);
alter table public.inrcy_account_subscriptions add column billing_charge_net_eur numeric(12,2) check(billing_charge_net_eur>=0);
comment on column public.subscriptions.billing_charge_net_eur is 'Exact verified net recurring charge at billing cadence. Never infer tax from an unqualified gross amount.';
comment on column public.inrcy_account_subscriptions.billing_charge_net_eur is 'Exact verified net recurring charge at billing cadence, independently of monthly equivalents.';
notify pgrst, 'reload schema';
