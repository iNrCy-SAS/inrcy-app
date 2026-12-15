import test from 'node:test';import assert from 'node:assert/strict';import {createHash,randomUUID} from 'node:crypto';
import {modules,policy,contact} from './domain-registration.fixture.mjs';
const load=modules(),api=load('lib/sites/domainRegistrarClient.ts'),rules=load('lib/sites/domainRegistrationPolicy.ts'),contracts=load('lib/sites/domainRegistrationContracts.ts'),quotes=load('lib/sites/domainRegistrationQuote.ts');
const now=Date.now(),configuration={OVH_REGISTRAR_ENDPOINT:'ovh-eu',OVH_REGISTRAR_APPLICATION_KEY:'local-app',OVH_REGISTRAR_APPLICATION_SECRET:'local-secret',OVH_REGISTRAR_CONSUMER_KEY:'local-consumer'},ORIGIN='https://api.eu.ovhcloud.com/1.0';
test('policy v2 uses HT for both ceilings, rejects old policy for new purchases and never invents tax',()=>{
 assert.deepEqual(rules.readDomainRegistrationPolicy({INRCY_DOMAIN_REGISTRATION_POLICY:JSON.stringify(policy)}),policy);
 for(const patch of[{maxRegistrationExclTaxCents:3001},{maxRenewalExclTaxCents:3001},{allowedTlds:['.fr','.com','.net','.io']},{currency:'USD'},{allowAutomaticPayment:false}])assert.equal(rules.readDomainRegistrationPolicy({INRCY_DOMAIN_REGISTRATION_POLICY:JSON.stringify({...policy,...patch})}),null);
 assert.equal(rules.registrarPriceCents({currencyCode:'EUR',value:1.23}),123);assert.throws(()=>rules.registrarPriceCents({currencyCode:'EUR',value:1.231}));assert.throws(()=>contracts.parseDomainRegistrant({...contact,accuracyConfirmed:false}));assert.throws(()=>contracts.parseDomainRegistrant({...contact,accountId:randomUUID()}));
 const prior=process.env.INRCY_DOMAIN_REGISTRATION_POLICY;try{const legacy={...policy};delete legacy.maxRegistrationExclTaxCents;process.env.INRCY_DOMAIN_REGISTRATION_POLICY=JSON.stringify({...legacy,version:1,maxRegistrationInclTaxCents:3000});const service=modules({'./creationAccess':{},'./siteAdminDatabase':{siteAdminDatabase:{}}})('lib/sites/domainRegistrationService.ts');assert.throws(()=>service.createDomainRegistrationRuntime({accountId:randomUUID(),actorId:randomUUID()},new AbortController().signal,async()=>{}, {store:{},provider:{}}),e=>e.code==='SITE_DOMAIN_REGISTRATION_UNAVAILABLE');}finally{if(prior===undefined)delete process.env.INRCY_DOMAIN_REGISTRATION_POLICY;else process.env.INRCY_DOMAIN_REGISTRATION_POLICY=prior;}
});
test('dedicated registrar transport preserves exact signed bytes, validates TLS/namespace and never retries a mutation',async()=>{
 const calls=[],cart=randomUUID();let failure=null;
 const fetcher=async(url,init)=>{calls.push({url,method:init.method,body:init.body});if(url===ORIGIN+'/auth/time')return Response.json(Math.floor(now/1000));assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');assert.equal(init.headers['User-Agent'],'iNrCyRegistrar/1.0');const payload=init.body??'',timestamp=init.headers['X-Ovh-Timestamp'];assert.equal(init.headers['X-Ovh-Signature'],'$1$'+createHash('sha1').update(['local-secret','local-consumer',init.method,url,payload,timestamp].join('+')).digest('hex'));
  if(failure==='network')throw Error('LOCAL_PROVIDER_SECRET_DETAIL');if(failure==='http')return Response.json({message:'LOCAL_PROVIDER_SECRET_DETAIL'},{status:503});return Response.json(url.endsWith('/checkout')?{orderId:101}:url.endsWith('/domain/contact')?{id:11}:{cartId:cart,items:[]});};
 const p=api.createDomainRegistrarClient(new AbortController().signal,{environment:configuration,fetcher,now:()=>now});let barriers=0;
 await p.createCart('iNrCy domain '+randomUUID(),new Date(now+600000).toISOString(),async()=>{barriers++;});await p.createContact(contact,async()=>{barriers++;});const sent=JSON.parse(calls.find(v=>v.url.endsWith('/domain/contact')).body);assert.equal(sent.companyNationalIdentificationNumber,contact.nationalIdentificationNumber);assert.equal(sent.nationalIdentificationNumber,undefined);assert.equal(sent.legalAge,undefined);
 await p.checkContact('atelier-local.fr',contact);assert.deepEqual(Object.keys(JSON.parse(calls.at(-1).body)),['owner']);
 await p.checkout(cart,async()=>{barriers++;});assert.equal(barriers,3);assert.deepEqual(JSON.parse(calls.at(-1).body),{autoPayWithPreferredPaymentMethod:true,waiveRetractationPeriod:true});
 for(const kind of['http','network']){failure=kind;const before=calls.length;await assert.rejects(p.checkout(cart,async()=>{}),e=>e.dispatched===true&&!e.message.includes('SECRET'));assert.equal(calls.length-before,1);}
 const before=calls.length;assert.throws(()=>p.checkout('../foreign',async()=>{}));assert.equal(calls.length,before);
 for(const env of[{...configuration,OVH_REGISTRAR_ENDPOINT:'ovh-ca'},{...configuration,NODE_TLS_REJECT_UNAUTHORIZED:'0'},{OVH_APPLICATION_KEY:'inventory'}])assert.throws(()=>api.createDomainRegistrarClient(new AbortController().signal,{environment:env,fetcher}));
});
test('official checkout aliases are accepted only behind one exact product and approved owner configuration',()=>{
 const q={id:randomUUID(),account_id:randomUUID(),launch_id:randomUUID(),domain:'atelier-local.fr',cart_id:randomUUID(),item_id:202,contact_id:101,registrant_hash:'a'.repeat(64)},cart={cartId:q.cart_id,items:[202],expire:new Date(now+600000).toISOString()},item={cartId:q.cart_id,itemId:202,duration:'P1Y',settings:{domain:q.domain,quantity:1,pricingMode:'create-default'},options:[],configurations:[501,502]},configs=[{id:501,label:'OWNER_CONTACT',value:'/me/contact/101'},{id:502,label:'OWNER_LEGAL_AGE',value:'true'}];
 const money=v=>({currencyCode:'EUR',value:v}),offer=[{action:'create',phase:'ga',orderable:true,pricingMode:'create-default',duration:['P1Y'],prices:[{label:'RENEW',price:money(30)}]}],checkout={orderId:null,contracts:[{name:'Domaine',url:'https://www.ovh.com/contract.pdf',content:'conditions'}],details:[{cartItemID:null,quantity:1,domain:'*001'},{cartItemID:null,quantity:1,domain:'*001.001'}],prices:{withoutTax:money(30),tax:money(8.7),withTax:money(38.7)}};
 const build=(c=cart,i=item,o=offer,co=configs,ch=checkout)=>quotes.buildIncludedRegistrationQuote(q,policy,o,c,i,ch,now,co);
 assert.equal(build().registrationInclTaxCents,3870);assert.equal(build().registrationExclTaxCents,3000);
 const live={...item,configurations:[501,502,503]},domain={id:503,label:'domain',value:q.domain};
 assert.equal(build(cart,live,offer,[...configs,domain]).registrationInclTaxCents,3870);
 for(const change of [{value:'foreign.fr'},{id:501},{label:'DNS'},{label:'OWNER_LEGAL_AGE',value:'true'}])
  assert.throws(()=>build(cart,live,offer,[...configs,{...domain,...change}]));
 const pdf='https://storage.gra.cloud.ovh.net/v1/AUTH_325716a587c64897acbef9a4a4726e38/contracts/65ffb10-contrat_partDomain-FR-12.0.pdf';
 const check=url=>quotes.registrationContracts({contracts:[{name:'Domaine',url}]});
 assert.equal(check(pdf)[0].url,pdf);
 for(const url of [pdf+'?rewrite',pdf.replace('gra','sbg'),pdf.replace('AUTH_3','AUTH_4'),pdf.replace('contracts','uploads'),pdf.replace('.pdf','.html'),pdf.replace('https','http')])
  assert.throws(()=>check(url));
 for(const c of[{...cart,items:[202,999]}])assert.throws(()=>build(c));
 for(const i of[{...item,duration:'P2Y'},{...item,options:[999]},{...item,settings:{...item.settings,domain:'foreign.fr'}},{...item,settings:{...item.settings,quantity:2}}])assert.throws(()=>build(cart,i));
 assert.throws(()=>build(cart,item,[{...offer[0],pricingMode:'create-premium'}]));assert.throws(()=>build(cart,item,offer,[{...configs[0],value:'/me/contact/999'},configs[1]]));assert.throws(()=>build(cart,item,offer,configs,{...checkout,prices:{...checkout.prices,withoutTax:money(30.01),withTax:money(38.71)}}));
});
