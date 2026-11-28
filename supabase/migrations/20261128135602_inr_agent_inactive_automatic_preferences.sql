begin;
set local lock_timeout = '5s';

-- Choosing automatic publication while the scheduler is paused is a preference,
-- not execution consent. Active automatic publication still requires a valid
-- server-issued opt-in; action and scheduled-job authorization stay unchanged.
create or replace function public.inrcy_guard_inr_agent_admin_settings()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_high_frequency boolean := new.frequency in ('daily', 'five_times_weekly');
  v_automatic boolean := new.validation_mode = 'admin_automatic_publish';
  v_rights record;
begin
  if v_high_frequency or v_automatic then
    if new.automation_key is distinct from 'publish' then
      raise exception 'INR_AGENT_ADMIN_OPTIONS_REQUIRED' using errcode = '42501';
    end if;
    if not public.inrcy_is_inr_agent_admin_account(new.user_id) then
      select * into v_rights from public.inrcy_inr_agent_publication_plan_rights(new.user_id);
      if (v_high_frequency and not v_rights.can_use_high_frequency)
         or (v_automatic and not v_rights.can_publish_without_validation) then
        raise exception 'INR_AGENT_ADMIN_OPTIONS_REQUIRED' using errcode = '42501';
      end if;
    end if;
  end if;
  if v_automatic and new.enabled is true
    and exists (select 1 from public.inr_agent_settings where user_id = new.user_id and global_enabled = true)
    and not public.inrcy_inr_agent_admin_opt_in_valid(new.metadata -> 'adminPublishOptIn') then
    raise exception 'INR_AGENT_ADMIN_OPT_IN_REQUIRED' using errcode = '23514';
  end if;
  return new;
end;
$$;

commit;
