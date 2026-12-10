/* Synthetic localhost PostgreSQL/PGlite fixture only. No DNS, TLS or WordPress calls.
 * Every CHECK, FK and trigger stays enabled. This is not a production-ready-site proof. */
import {randomUUID,createHash} from 'node:crypto';
const H=x=>createHash('sha256').update(x).digest('hex');
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
export const domainHash=x=>H(JSON.stringify(canonical(x)));
export async function seedReadyDomainGraph({db,call,ADMIN,authorityId,displayName='Base 90',domain='client-review.fr',sslBudget=null}){
 const one=async(...args)=>(await db.query(...args)).rows[0];
 const a=await one('SELECT * FROM site_admin_pilot.site_sql_authorities WHERE id=$1',[authorityId]);
 if(!a)throw Error('FIXTURE_AUTHORITY_REQUIRED');
 const slotId=randomUUID(),poolId=randomUUID(),connectionId=randomUUID(),operationId=randomUUID(),launchId=randomUUID();
 const hex=slotId.replaceAll('-',''),prefix='inrcy_pool_'+hex.slice(0,10)+'_',schema='inrcy_site_'+hex.slice(0,10),user='inrcy_s_'+hex.slice(0,8);
 const home=(await one('SELECT home_root FROM site_admin_pilot.site_sql_hosting_resources WHERE hosting_key=$1',[a.hosting_key])).home_root;
 const rootName='inrcy-site-'+slotId,technicalUrl='https://s-'+hex+'.inrcy.fr/',baseIdentity=H(slotId+'base'),installationHash=H(slotId+'install');
 const placement={hostingKey:a.hosting_key,root:home+'/'+rootName,technicalUrl,proofHash:H(slotId+'placement'),resourceKey:H(slotId+'resource')};
 const binding=(await one('SELECT site_admin_pilot.site_sql_namespace_binding_v2($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) value',[slotId,authorityId,operationId,schema,user,prefix,placement.root,technicalUrl,a.hosting_key,placement.resourceKey])).value;
 const qualificationProof={version:1,proofId:'local-domain-review:'+slotId,backupVerified:true,installationScopeVerified:true,blankWordPressVerified:true,exclusiveCredentialsVerified:true,technicalUrlVerified:true};
 const proofHash=H(slotId+'native-proof'),credential='synthetic-local-only-ciphertext-'.repeat(3);
 await db.query(`INSERT INTO site_admin_pilot.site_wordpress_pool(id,display_name,resource_key,technical_url,qualification_status,qualification_revision,qualification_fingerprint,qualification_proof,qualified_at,credential_enc,created_by,qualified_by)
 VALUES($1,$2,$3,$4,'ready',1,$5,$6,clock_timestamp(),$7,$8,$8)`,[poolId,displayName,placement.resourceKey,technicalUrl,proofHash,qualificationProof,credential,ADMIN]);
 const nativeProof={proofHash,authorityFingerprint:a.identity_fingerprint,operationId,prefix,schemaName:schema,databaseUser:user,sqlCredentialPolicyVersion:2,sqlNamespaceBindingHash:binding,
  editorIdentityHash:H(slotId+'editor'),editorApplicationPasswordHash:H(slotId+'editor-secret'),sqlPrincipalIdentityHash:H(slotId+'sql'),sqlPasswordHash:H(slotId+'sql-secret'),installationHash,
  publisherRelease:'4.1',publisherManifestSha256:'04081bd6ba27096d1dadeb82eaca4ebf8ada7af6659789857d49d1b83adf4eb1',projectMaxPages:6,
  publisherPageIds:['home','services','about','approach','faq','contact'],publisherCapabilitiesHash:'2df3b9e27b072d33faf9447b8ef1be51ea7c685e0d878f2d3ef642d7cdcf2963'};
 await db.query(`INSERT INTO site_admin_pilot.site_sql_pool_slots(id,authority_id,operation_id,prefix,schema_name,database_user,pool_id,phase,placement,native_proof,qualification_revision,budget_bytes,table_budget,sql_credential_policy_version,sql_namespace_binding_hash)
 VALUES($1,$2,$3,$4,$5,$6,$7,'ready',$8,$9,1,52428800,14,2,$10)`,[slotId,authorityId,operationId,prefix,schema,user,poolId,placement,nativeProof,binding]);
 await db.query(`INSERT INTO site_admin_pilot.site_wordpress_pool_routes(pool_id,technical_url,qualification_revision,ovh_service_name,document_root,base_identity,installation_fingerprint,verified_at)
 VALUES($1,$2,1,$3,$4,$5,$6,clock_timestamp())`,[poolId,technicalUrl,a.hosting_key,rootName,baseIdentity,installationHash]);
 await db.query(`INSERT INTO site_admin_pilot.site_wordpress_connections(id,account_id,credential_enc,snapshot,created_by)VALUES($1,$2,$3,$4,$2)`,[connectionId,ADMIN,credential,{siteUrl:technicalUrl}]);
 const assignmentId=(await one(`INSERT INTO site_admin_pilot.site_wordpress_pool_assignments(pool_id,account_id,actor_id,idempotency_key,request_hash,status,qualification_revision,pool_version,lease_expires_at,connection_id,completed_at)
 VALUES($1,$2,$2,$3,$4,'assigned',1,1,clock_timestamp()+interval '1 hour',$5,clock_timestamp())RETURNING id`,[poolId,ADMIN,randomUUID(),H(slotId+'assignment'),connectionId])).id;
 const project={version:1,pages:['home','services','about','approach','faq','contact'].map(key=>({key,title:key,sections:[]}))},projectHash=domainHash(project);
 const publicationId=await call('site_creation_publication_begin',[ADMIN,ADMIN,randomUUID(),projectHash,project,0]);
 await db.query("UPDATE site_admin_pilot.site_creation_publications SET status='applied',receipt=$2 WHERE id=$1",[publicationId,{version:1,projectHash,noindex:true}]);
 const returned=await call('site_domain_launch_begin',[launchId,ADMIN,ADMIN,randomUUID(),domain,'existing','inrcy-v1='+H(launchId+'challenge')]);
 if(returned!==launchId)throw Error('FIXTURE_LAUNCH_ID');
 await db.query("UPDATE site_admin_pilot.site_domain_launches SET phase='ownership_verified',ownership_verified_at=clock_timestamp(),safe_status='preparing',version=version+1 WHERE id=$1",[launchId]);
 const base='/hosting/web/'+a.hosting_key,attachment={key:'attachment',method:'POST',path:base+'/attachedDomain',body:{domain,path:rootName,ssl:false,bypassDNSConfiguration:true,cdn:'none',ipLocation:'FR'},before:null,desired:{domain,path:rootName,cdn:'none',ipLocation:'FR',sslRequested:false}};
 const ssl={key:'ssl',method:'POST',path:base+'/attachedDomain/'+domain+'/ssl',body:null,before:null,desired:{domain,provider:'LETSENCRYPT',status:'created'}};
 // This fixed .fr fixture supplies the reviewed PSL result explicitly. It is not a last-two-labels implementation.
 // Any different fixture domain must supply its real parser result rather than inherit a guessed bucket.
 if(!sslBudget&&domain!=='client-review.fr')throw Error('FIXTURE_PSL_RESULT_REQUIRED');
 const budget=sslBudget??{registeredDomain:'client-review.fr',source:'psl_icann',version:'tldts-7.6.6'};
 const planBody={version:2,target:{serviceName:a.hosting_key,documentRoot:rootName,technicalUrl,domain},zone:domain,subDomain:'',ipv4:'5.135.23.164',ipv6:null,externalControl:null,
  sslBudgetScope:budget.registeredDomain,sslBudgetSource:budget.source,sslBudgetVersion:budget.version,actions:[attachment,ssl]};
 const plan={...planBody,fingerprint:domainHash(planBody)},payloadHash=domainHash(attachment);
 await db.query("UPDATE site_admin_pilot.site_domain_launches SET phase='routing_requested',route_plan=$2,routing_steps=$3,version=version+1 WHERE id=$1",[launchId,plan,JSON.stringify([{key:'attachment',requestHash:payloadHash,status:'requested'}])]);
 const launch=await one('SELECT * FROM site_admin_pilot.site_domain_launches WHERE id=$1',[launchId]);
 // The technical certificate cache stays separate from the professional alias SSL head.
 await db.query(`INSERT INTO site_admin_pilot.site_ssl_certificates(pool_id,technical_url,observed_at,valid_until,tls_verified,certificate_sha256,proof_hash)
 VALUES($1,$2,clock_timestamp(),clock_timestamp()+interval '30 days',true,$3,$4)`,[poolId,technicalUrl,H(slotId+'technical-certificate'),H(slotId+'technical-tls-proof')]);
 const proof=()=>({source:'dns_txt_and_public_routing',domain,challengeName:launch.challenge_name,challengeValue:launch.challenge_value,routeFingerprint:plan.fingerprint,
  registeredDomain:budget.registeredDomain,registeredDomainSource:budget.source,registeredDomainVersion:budget.version,
  ownershipVerified:true,routingVerified:true,observedAt:new Date().toISOString(),proofHash:H(launchId+'fresh-txt-routing')});
 return {launchId,launch,slotId,poolId,connectionId,assignmentId,publicationId,technicalUrl,domain,rootName,placement,baseIdentity,plan,attachment,ssl,payloadHash,proof};
}
