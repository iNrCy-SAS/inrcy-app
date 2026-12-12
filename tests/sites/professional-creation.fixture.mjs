import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {ACCOUNT,OTHER,require,ROOT} from './import-ai.fixture.mjs';
const {PGlite}=require('@electric-sql/pglite');
export async function database(){
 const db=new PGlite();
 await db.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY); CREATE TABLE public.inrcy_accounts(id uuid PRIMARY KEY); CREATE TABLE public.inrcy_account_members(account_id uuid,auth_user_id uuid,role text,is_default boolean); CREATE TABLE public.subscriptions(user_id uuid PRIMARY KEY,plan text,app_edition text,status text,start_date date,end_date date); CREATE TABLE public.inrcy_account_subscriptions(account_id uuid,auth_user_id uuid,plan text,app_edition text,status text,start_date date,end_date date); GRANT USAGE ON SCHEMA public,auth TO service_role,anon,authenticated; GRANT SELECT,UPDATE ON public.inrcy_accounts,public.inrcy_account_members,public.subscriptions,public.inrcy_account_subscriptions TO service_role;");
 await db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations/20261212165000_site_professional_creation.sql'),'utf8'));
 for(const account of [ACCOUNT,OTHER]){
  await db.query('INSERT INTO public.inrcy_accounts VALUES($1)',[account]);await db.query('INSERT INTO auth.users VALUES($1)',[account]);
  await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true)",[account]);
  await db.query("INSERT INTO public.inrcy_account_subscriptions VALUES($1,$1,'Premium','standard','active',current_date-1,NULL)",[account]);
 }
 function call(name,args,role='service_role'){
  assert.match(name,/^inrcy_pro_site_[a-z_]+$/);
  for(const k of Object.keys(args))assert.match(k,/^p_[a-z_]+$/);
  assert.ok(['service_role','authenticated','anon'].includes(role));
  return db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE '+role);
   return (await tx.query('SELECT public.'+name+'('+Object.keys(args).map((k,i)=>k+'=>$'+(i+1)).join(',')+') AS result',Object.values(args))).rows[0].result;});
 }
 return {db,call};
}
