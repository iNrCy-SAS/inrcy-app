import {readFile} from 'node:fs/promises';
import {createMediaCreditDatabase} from '../helpers/media-credit-sql-fixture.mjs';

export const migration=async name=>(await readFile(new URL('../../supabase/migrations/'+name+'.sql',import.meta.url),'utf8')).replaceAll('\r\n','\n');

// Only synthetic prerequisite tables. Funding, locks, pools, native media RPCs,
// rollover, legacy import, and the Site receipt all use the real migrations.
export async function createSiteStudioDatabase() {
  const db=await createMediaCreditDatabase({preferences:true});
  try {
    await db.exec(`
      CREATE TABLE public.inr_agent_actions(id uuid PRIMARY KEY,user_id uuid,status text,automation_key text,action_type text,metadata jsonb);
      CREATE SCHEMA storage;
      CREATE TABLE storage.objects(id uuid PRIMARY KEY,bucket_id text,name text,created_at timestamptz);
      ALTER TABLE public.inrcy_account_members ADD COLUMN is_default boolean NOT NULL DEFAULT true;
      ALTER TABLE public.pro_media_library ADD COLUMN bucket_name text, ADD COLUMN storage_path text;
      ALTER TABLE public.subscriptions ADD COLUMN plan text, ADD COLUMN app_edition text, ADD COLUMN end_date date;
      CREATE TABLE public.inrcy_account_subscriptions(account_id uuid PRIMARY KEY,auth_user_id uuid,plan text,app_edition text,status text,start_date date,end_date date);
      CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text);
      GRANT USAGE ON SCHEMA public,auth TO service_role,anon,authenticated;
      GRANT SELECT ON public.inr_agent_actions,public.pro_media_library TO service_role;
      GRANT SELECT,UPDATE ON public.inrcy_accounts,public.inrcy_account_members,public.subscriptions,public.inrcy_account_subscriptions,public.profiles TO service_role;
    `);
    for(const name of [
      '20261013100955_unified_media_credits','20261013114612_standard_media_credits_735',
      '20261015174302_ai_media_reliability_finalization_and_temp_cleanup','20261016150636_inr_agent_automatic_media_credit_overdraft',
      '20261116134533_shared_monthly_media_credit_pools','20261209132403_ai_media_credit_rollover_cap_override',
    ]) await db.exec(await migration(name));
    await db.exec(`
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
    `);
    await db.exec(await migration('20261215012000_site_studio_wallet'));
    return db;
  } catch(error) {
    await db.close();
    throw error;
  }
}
