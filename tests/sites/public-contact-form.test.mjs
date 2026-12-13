import assert from 'node:assert/strict';
import test from 'node:test';
import {ACCOUNT,PUB,SITE,modules,require} from './static-renderer.fixture.mjs';

const PILOT='636340f6-2017-4b1c-b698-49b3e1c7c482', OTHER='40000000-0000-4000-8000-000000000004';
const HOME='https://atelier.example.test/', technical='https://sites.example.test/atelier/';
const visitor={name:'Camille Visiteur',email:'camille@example.test',message:'Bonjour,\nune demande déjà adressée par ce contact.',lang:'fr',website:''};
const fullRoute='app/api/sites/contact/[siteId]/[token]/route.ts';
const copy=structuredClone;
function harness(owner=ACCOUNT) {
 const pilot=owner===PILOT,table=pilot?'site_static_':'inrcy_pro_site_static_';
 const canonical={id:SITE,account_id:owner,current_publication_id:PUB,provider:'ovh_static',state:'ready',technical_url:technical,domain_state:'live',domain_proof_hash:'a'.repeat(64),public_domain:'atelier.example.test',public_url:HOME,version:2};
 const active={id:PUB,account_id:owner,site_id:SITE,status:'applied',phase:'applied',version:2,base_url:HOME};
 const db={sites:copy(canonical),publications:copy(active)}, rows=new Map(),reads=[],limits=[];
 const faults={rate:null,database:false,write:false,dropped:false};
 const load=modules({
  './siteAdminDatabase':{siteAdminDatabase:{from(name){
    reads.push(name);const checks={};
    const cursor={select(){return cursor},eq(k,v){checks[k]=v;return cursor},abortSignal(){return cursor},async maybeSingle(){
      const obj=name===table+'sites'?db.sites:name===table+'publications'?db.publications:undefined;
      if(name===table+'publications')assert.deepEqual(checks,{id:db.sites.current_publication_id,site_id:SITE,account_id:owner});
      return {data:obj&&Object.entries(checks).every(([k,v])=>obj[k]===v)?obj:null,error:faults.database?{code:'unavailable'}:null};
    }};return cursor;
  }}},
  '@/lib/rateLimit':{getClientIp:()=> '192.0.2.1',enforceRateLimit:async config=>{limits.push(config);return config.name===faults.rate?new Response(null,{status:429,headers:{'retry-after':'60'}}):null}},
  '@/lib/notificationWriter':{insertNotificationOnce:async row=>{if(faults.write)throw Error('offline');const k=row.user_id+row.dedupe_key;if(faults.dropped||rows.has(k))return {inserted:false,data:null};rows.set(k,structuredClone(row));return {inserted:true,data:row}}},
  '@/lib/supabaseAdmin':{supabaseAdmin:{from(table){assert.equal(table,'notifications');const params={};const cursor={select(){return cursor},eq(k,v){params[k]=v;return cursor},abortSignal(){return cursor},async maybeSingle(){return {data:rows.has(params.user_id+params.dedupe_key)?{id:PUB}:null,error:null}}};return cursor}}},
 });
 const {createSiteContactAction}=load('lib/sites/siteContactEndpoint.ts'),{POST}=load(fullRoute);
 const action=createSiteContactAction(SITE,owner);
 const post=(body=visitor,url=action,extra={})=>{
  const parsed=new URL(url),[siteId,token]=parsed.pathname.split('/').slice(-2);
  return POST(new Request(url,{method:'POST',body:new URLSearchParams(body),...extra}),{params:Promise.resolve({siteId,token})});
 };
 return {post,owner,action,load,db,reads,rows,limits,faults,createSiteContactAction};
}
test.before(()=>{process.env.INRCY_WIDGETS_SIGNING_SECRET='test contact form signer with enough entropy';});
test('active pilot and professional deployments deliver the complete message atomically to the site owner, without a mail delivery',async()=>{
 for(const account of [ACCOUNT,PILOT]){
  const h=harness(account);
  assert.match(new URL(h.action).pathname,/\/c1\.[A-Za-z0-9_-]{43}$/u);
  const all=await Promise.all([h.post(),h.post()]);assert.deepEqual(all.map(r=>r.status),[200,200]);assert.equal(h.rows.size,1);
  const row=[...h.rows.values()][0];assert.equal(row.user_id,account);assert.equal(row.body,visitor.name+' · '+visitor.email+'\n\n'+visitor.message);
  assert.deepEqual(row.meta,{site_id:SITE});assert.ok(!row.dedupe_key.includes(visitor.email));assert.equal(row.kind,'site_contact_message');
  const html=await all[0].text();assert.ok(html.includes('href="'+HOME+'"'));assert.ok(!html.includes(visitor.email)&&!html.includes(visitor.name));
  assert.equal(all[0].headers.get('cache-control'),'private, no-store');assert.equal(all[0].headers.get('referrer-policy'),'no-referrer');
  h.db.publications.base_url=technical;h.db.sites.domain_state='unconfigured';
  const later=await h.post({...visitor,message:'Une question différente.',lang:'en'});assert.equal(later.status,200);assert.ok((await later.text()).includes('href="'+technical+'"'));
  assert.equal(h.rows.size,2);
 }
});
test('different owners or sites, stale releases, news tokens and unverified return destinations cannot deliver',async()=>{
 const h=harness();const news=h.load('lib/sites/siteStaticNewsToken.ts').staticNewsToken(SITE,ACCOUNT,process.env.INRCY_WIDGETS_SIGNING_SECRET);
 for(const invalid of [h.createSiteContactAction(SITE,OTHER),h.action.replace(SITE,OTHER),h.action.replace(/c1\..+$/u,news)])assert.equal((await h.post(visitor,invalid)).status,404);
 const baseline=copy(h.db);
 for(const [table,k,v] of [['sites','version',6],['sites','state','preparing'],['publications','account_id',OTHER],['publications','phase','prepared'],['publications','site_id',OTHER],['publications','base_url','https://foreign.example.test/'],['sites','domain_proof_hash',null]]){
  Object.assign(h.db,copy(baseline));h.db[table][k]=v;const result=await h.post();assert.equal(result.status,404);assert.ok(!(await result.text()).includes('href='));
 }
 assert.equal(h.rows.size,0);
});
test('honeypot, length limits, duplicate fields, rate limits and delivery failures produce a bounded accessible result',async()=>{
 const h=harness();
 assert.equal((await h.post({...visitor,website:'spam'})).status,200);
 for(const p of [{name:''},{name:'x'.repeat(121)},{email:'broken'},{message:'x'.repeat(3001)},{message:'hello\u0000there'}])assert.equal((await h.post({...visitor,...p})).status,400);
 assert.equal((await h.post({...visitor,message:'x'.repeat(60*1024)})).status,413);
 const duplicates=new URLSearchParams(visitor);duplicates.append('email','duplicate@example.test');assert.equal((await h.post(duplicates)).status,400);
 assert.equal((await h.post(visitor,h.action,{headers:{'content-type':'application/json'}})).status,415);
 for(const limit of ['site_contact_ip','site_contact_owner']){h.faults.rate=limit;const blocked=await h.post();assert.equal(blocked.status,429);assert.equal(blocked.headers.get('retry-after'),'60');assert.ok((await blocked.text()).includes('<h1>'))}
 h.faults.rate=null;h.faults.dropped=true;assert.equal((await h.post()).status,503);h.faults.dropped=false;
 h.faults.write=true;assert.equal((await h.post()).status,503);
 h.faults.database=true;assert.equal((await h.post()).status,503);assert.equal(h.rows.size,0);
});
test('a visitor submits the production HTML form in Chromium, sees confirmation and returns to the verified site',async()=>{
 const h=harness(),browser=await require('playwright').chromium.launch();
 try{
  const page=await browser.newPage();const html=h.load('lib/sites/siteContactForm.ts');
  const render=html.renderSiteContactForm;
  const form=render({language:'fr',designSystem:'luxe-4'},h.action);let submissions=0;
  await page.route('**/*',async route=>{
   const req=route.request(),url=req.url();
   if(url===HOME+'contact/')return route.fulfill({contentType:'text/html',body:'<!doctype html><main>'+form+'</main>'});
   if(url===HOME)return route.fulfill({contentType:'text/html',body:'<main>Atelier</main>'});
   if(url===h.action&&req.method()==='POST'){
    submissions++;const r=await h.post(new URLSearchParams(req.postData()??''));return route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:await r.text()});
   }
   throw Error('Unexpected public navigation');
  });
  await page.goto(HOME+'contact/');await page.locator('[name=name]').fill(visitor.name);await page.locator('[name=email]').fill(visitor.email);await page.locator('[name=message]').fill(visitor.message);
  await page.getByRole('button').click();await page.getByRole('heading',{name:'Votre message a été transmis.'}).waitFor();assert.equal(submissions,1);assert.equal(h.rows.size,1);
  assert.ok(!page.url().includes('camille'));await page.getByRole('link',{name:'Retourner au site'}).click();assert.equal(page.url(),HOME);
 }finally{await browser.close()}
});

test('a Turkish contact form returns local validation and confirmation and a localized owner notification',async()=>{
 const h=harness();h.db.publications.site_language='tr';
 const message={...visitor,name:'Çağlar Işık',message:'İç mekân hakkında bilgi almak istiyorum.',lang:'tr'};
 const invalid=await h.post({...message,email:'bad'});assert.equal(invalid.status,400);assert.match(await invalid.text(),/mesajınızı kontrol edin/u);
 const response=await h.post(message);assert.equal(response.status,200);
 const html=await response.text();assert.match(html,/<html lang="tr">/u);assert.match(html,/Mesajınız iletildi/u);assert.match(html,/Siteye dön/u);
 const [row]=h.rows.values();assert.equal(row.title,'Web sitenizden yeni bir mesaj aldınız');assert.ok(row.body.includes(message.message));
});
