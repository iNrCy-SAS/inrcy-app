import test from 'node:test';
import assert from 'node:assert/strict';
import {modules} from './static-renderer.fixture.mjs';

const input={id:'70000000-0000-4000-8000-000000000007',domain:'atelier-example.fr',providerOrderId:42,amountCents:1234,status:'notPaid'};
const ordered={...input,status:'ordered'};
const destination='contact@admin-inrcy.com';
function runtime({env={},result,fail=false}={}){
 const mails=[];
 const load=modules({'@/lib/env':{optionalEnv:(key,fallback='')=>env[key]??fallback},'@/lib/txMailer':{sendMonitoringMailWithResult:async mail=>{mails.push(mail);if(fail)throw Error('fixture-only transport failure');return result??{accepted:[mail.to],rejected:[]};}}});
 const api=load('lib/sites/domainOrderAlert.ts');
 return{mails,send:api.sendDomainOrderAlert,notify:api.sendDomainOrderNotification};
}
test('pending-payment alert uses the internal monitoring mailbox and a fixed safe OVH manager link',async()=>{
 const r=runtime();assert.equal(await r.send(input),true);assert.equal(r.mails.length,1);
 const mail=r.mails[0];assert.equal(mail.to,destination);assert.match(mail.subject,/Paiement OVH en attente/u);
 for(const value of['atelier-example.fr','42','12,34','notPaid',input.id,'Ne recréez pas la commande et ne payez pas deux fois'])assert.ok(mail.text.includes(value),value);
 assert.match(mail.html,/<a href="https:\/\/www\.ovh\.com\/manager\/"/u);
 assert.doesNotMatch(mail.html,/href="(?:javascript:|http:|.*\?)/u);
 assert.equal(Object.keys(mail).filter(key=>['cc','bcc','replyTo'].includes(key)).length,0);
});
test('unknown outcome and missing OVH number explicitly require reconciliation without a second order',async()=>{
 const r=runtime();assert.equal(await r.send({...input,status:'unknown',providerOrderId:null}),true);
 const mail=r.mails[0];assert.match(mail.subject,/non confirmé/u);assert.match(mail.text,/peut déjà exister/u);assert.match(mail.text,/L’absence de numéro ne prouve pas/u);assert.doesNotMatch(mail.text,/Commande OVH : 0/u);
 const other=runtime();await other.send({...input,status:'checking'});assert.match(other.mails[0].subject,/Commande OVH en attente/u);assert.doesNotMatch(other.mails[0].subject,/Paiement OVH en attente/u);
});
test('only the private domain-order override can change the recipient, independently of billing or customer email',async()=>{
 for(const[env,expected]of[[{},destination],[{INRCY_DOMAIN_ORDER_ALERT_EMAIL:' ops@example.org ',INRCY_SUBSCRIPTION_ALERT_EMAIL:'billing@example.org'},'ops@example.org'],[{INRCY_SUBSCRIPTION_ALERT_EMAIL:'billing@example.org'},destination],[{INRCY_DOMAIN_ORDER_ALERT_EMAIL:' ',INRCY_SUBSCRIPTION_ALERT_EMAIL:'billing@example.org'},destination]]){
  const r=runtime({env});
  for(const [send,value] of [[r.send,input],[r.notify,ordered]]){
   assert.equal(await send({...value,clientEmail:'client@example.org',to:'other@example.org'}),true);
   const mail=r.mails.at(-1);
   assert.equal(mail.to,expected);
   assert.doesNotMatch(JSON.stringify(mail),/client@example\.org|other@example\.org|billing@example\.org/u);
   assert.equal(Object.keys(mail).filter(key=>['cc','bcc','replyTo'].includes(key)).length,0);
  }
 }
 for(const invalid of ['ops@example.org,client@example.org','ops@example.org\r\nBcc: client@example.org','<ops@example.org>','ops@example.org\n','\r\n','ops@example.org\u2028Bcc: bad']){
  const r=runtime({env:{INRCY_DOMAIN_ORDER_ALERT_EMAIL:invalid}});
  assert.equal(await r.send(input),false);
  assert.equal(await r.notify(ordered),false);
  assert.equal(r.mails.length,0);
 }
});
test('message ID and transport idempotency key are stable per saved order, without local in-memory dedupe',async()=>{
 const r=runtime();await r.send(input);await r.send(input);assert.equal(r.mails.length,2);
 assert.deepEqual(r.mails[0],r.mails[1]);assert.match(r.mails[0].idempotencyKey,/^inrcy-domain-order-alert-v1-[a-f0-9]{64}$/u);
 assert.equal(r.mails[0].messageId,`<${r.mails[0].idempotencyKey}@inrcy.com>`);
 await r.send({...input,id:'80000000-0000-4000-8000-000000000008'});assert.notEqual(r.mails[2].idempotencyKey,r.mails[0].idempotencyKey);
});
test('ordered and registered represent one transmission notice, separate from a blocking alert',async()=>{
 const r=runtime();
 assert.equal(await r.notify(ordered),true);
 assert.equal(await r.notify({...ordered,status:'registered'}),true);
 assert.equal(await r.send(input),true);
 const [mail,replayed,alert]=r.mails;
 assert.deepEqual(replayed,mail);
 assert.match(mail.subject,/Commande de domaine transmise à OVH.*atelier-example\.fr/u);
 for(const body of [mail.html,mail.text]){
  for(const value of [ordered.domain,input.id,'42','12,34','transmission','https://www.ovh.com/manager/'])assert.ok(body.includes(value),value);
  assert.doesNotMatch(body,/livr[ée]|en attente|[Pp]ayez|payment_pending|ordered|registered|enregistrement confirmé/u);
 }
 assert.match(mail.idempotencyKey,/^inrcy-domain-order-notification-v1-[a-f0-9]{64}$/u);
 assert.equal(mail.messageId,`<${mail.idempotencyKey}@inrcy.com>`);
 assert.notEqual(mail.idempotencyKey,alert.idempotencyKey);
 assert.notEqual(mail.messageId,alert.messageId);
 const retry=runtime();
 assert.equal(await retry.notify({...ordered,status:'registered'}),true);
 assert.deepEqual(retry.mails[0],mail);
 assert.equal(await r.notify({...ordered,id:'80000000-0000-4000-8000-000000000008'}),true);
 assert.notEqual(r.mails.at(-1).idempotencyKey,mail.idempotencyKey);
});
test('only acknowledged OVH orders with an exact eligible phase and a positive order number trigger a notice',async()=>{
 const r=runtime();
 for(const status of ['approved','checkout_requested','unknown','needs_attention','cancelled','notPaid','ORDERED','ordered ','registered\r\nBcc: x']){
  assert.equal(await r.notify({...ordered,status}),false);
 }
 for(const providerOrderId of [null,undefined,0,-1,1.5,'42',Number.MAX_SAFE_INTEGER+1]){
  for(const status of ['ordered','registered'])assert.equal(await r.notify({...ordered,providerOrderId,status}),false);
 }
 assert.equal(r.mails.length,0);
});
test('true requires recipient acceptance; rejection, ambiguous transport and invalid inputs return false',async()=>{
 for(const result of[{accepted:[],rejected:[]},{accepted:['foreign@example.org'],rejected:[]},{accepted:[destination],rejected:[destination]},{}]){
  const r=runtime({result});assert.equal(await r.send(input),false);assert.equal(await r.notify(ordered),false);
 }
 const objectRecipient=runtime({result:{accepted:[{address:destination.toUpperCase()}],rejected:[]}});assert.equal(await objectRecipient.send(input),true);
 assert.equal(await objectRecipient.notify(ordered),true);
 assert.equal(await runtime({fail:true}).send(input),false);
 assert.equal(await runtime({fail:true}).notify(ordered),false);
 for(const patch of[{id:'bad\r\nSubject: injected'},{domain:'<img>.fr'},{domain:'atelier-example.fr\n'},{domain:'https://atelier-example.fr/'},{domain:'atelier-example.fr?secret=1'},{status:'<script>'},{status:'unknown\nBcc: x'},{amountCents:-1},{amountCents:1.5},{amountCents:Infinity},{providerOrderId:0},{providerOrderId:1.5}]){const r=runtime();assert.equal(await r.send({...input,...patch}),false);assert.equal(await r.notify({...ordered,...patch}),false);assert.equal(r.mails.length,0);}
 const unicode=runtime();assert.equal(await unicode.send({...input,domain:'café-example.fr'}),true);assert.match(unicode.mails[0].text,/xn--caf-example-dbb.fr/u);
});
