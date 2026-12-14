import test from 'node:test';
import assert from 'node:assert/strict';
import {modules} from './static-renderer.fixture.mjs';

const input={id:'70000000-0000-4000-8000-000000000007',domain:'atelier-example.fr',providerOrderId:42,amountCents:1234,status:'notPaid'};
function runtime({env={},result,fail=false}={}){
 const mails=[];
 const load=modules({'@/lib/env':{optionalEnv:(key,fallback='')=>env[key]??fallback},'@/lib/txMailer':{sendMonitoringMailWithResult:async mail=>{mails.push(mail);if(fail)throw Error('fixture-only transport failure');return result??{accepted:[mail.to],rejected:[]};}}});
 return{mails,send:load('lib/sites/domainOrderAlert.ts').sendDomainOrderAlert};
}
test('pending-payment alert uses the internal monitoring mailbox and a fixed safe OVH manager link',async()=>{
 const r=runtime();assert.equal(await r.send(input),true);assert.equal(r.mails.length,1);
 const mail=r.mails[0];assert.equal(mail.to,'abonnement@inrcy.com');assert.match(mail.subject,/Paiement OVH en attente/u);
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
test('only private operator environment settings choose the recipient, with subscription alert fallback',async()=>{
 for(const[env,expected]of[[{INRCY_DOMAIN_ORDER_ALERT_EMAIL:' ops@example.org ',INRCY_SUBSCRIPTION_ALERT_EMAIL:'billing@example.org'},'ops@example.org'],[{INRCY_SUBSCRIPTION_ALERT_EMAIL:'billing@example.org'},'billing@example.org'],[{INRCY_DOMAIN_ORDER_ALERT_EMAIL:'',INRCY_SUBSCRIPTION_ALERT_EMAIL:' '},'abonnement@inrcy.com']]){
  const r=runtime({env});assert.equal(await r.send({...input,clientEmail:'client@example.org'}),true);assert.equal(r.mails[0].to,expected);assert.ok(!r.mails[0].text.includes('client@example.org'));
 }
 for(const destination of['ops@example.org,client@example.org','ops@example.org\r\nBcc: client@example.org','<ops@example.org>']){const r=runtime({env:{INRCY_DOMAIN_ORDER_ALERT_EMAIL:destination}});assert.equal(await r.send(input),false);assert.equal(r.mails.length,0);}
});
test('message ID and transport idempotency key are stable per saved order, without local in-memory dedupe',async()=>{
 const r=runtime();await r.send(input);await r.send(input);assert.equal(r.mails.length,2);
 assert.deepEqual(r.mails[0],r.mails[1]);assert.match(r.mails[0].idempotencyKey,/^inrcy-domain-order-alert-v1-[a-f0-9]{64}$/u);
 assert.equal(r.mails[0].messageId,`<${r.mails[0].idempotencyKey}@inrcy.com>`);
 await r.send({...input,id:'80000000-0000-4000-8000-000000000008'});assert.notEqual(r.mails[2].idempotencyKey,r.mails[0].idempotencyKey);
});
test('true requires recipient acceptance; rejection, ambiguous transport and invalid inputs return false',async()=>{
 for(const result of[{accepted:[],rejected:[]},{accepted:['foreign@example.org'],rejected:[]},{accepted:['abonnement@inrcy.com'],rejected:['abonnement@inrcy.com']},{}]){const r=runtime({result});assert.equal(await r.send(input),false);}
 const objectRecipient=runtime({result:{accepted:[{address:'ABONNEMENT@INRCY.COM'}],rejected:[]}});assert.equal(await objectRecipient.send(input),true);
 assert.equal(await runtime({fail:true}).send(input),false);
 for(const patch of[{id:'bad\r\nSubject: injected'},{domain:'<img>.fr'},{domain:'https://atelier-example.fr/'},{domain:'atelier-example.fr?secret=1'},{status:'<script>'},{status:'unknown\nBcc: x'},{amountCents:-1},{amountCents:1.5},{amountCents:Infinity},{providerOrderId:0},{providerOrderId:1.5}]){const r=runtime();assert.equal(await r.send({...input,...patch}),false);assert.equal(r.mails.length,0);}
 const unicode=runtime();assert.equal(await unicode.send({...input,domain:'café-example.fr'}),true);assert.match(unicode.mails[0].text,/xn--caf-example-dbb.fr/u);
});
