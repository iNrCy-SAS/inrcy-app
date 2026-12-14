import test from 'node:test';
import assert from 'node:assert/strict';
import {modules} from './static-renderer.fixture.mjs';
const render=modules()('lib/sites/siteLegalDocuments.ts').renderSiteLegalDocuments;
const seed={title:'Atelier public',contact:{email:'bonjour@example.test',phone:'+33 1 23 45 67 89'},pages:[{id:'home'},{id:'contact'}]};
const labels={fr:['Mentions légales','Politique de confidentialité'],en:['Legal notice','Privacy policy'],de:['Impressum','Datenschutzerklärung'],
 es:['Aviso legal','Política de privacidad'],it:['Note legali','Informativa sulla privacy'],nl:['Juridische informatie','Privacyverklaring'],
 pt:['Informações legais','Política de privacidade'],th:['ข้อมูลทางกฎหมาย','นโยบายความเป็นส่วนตัว'],zh:['法律声明','隐私政策'],tr:['Yasal bilgiler','Gizlilik politikası']};

test('ten languages show both documents, the public publisher, contact and host and keep jurisdiction independent of language',()=>{
 for(const [language,titles] of Object.entries(labels)){
  const project={...seed,language};
  const html=render(project,false);
  for(const title of titles) assert.ok(html.includes('<summary>'+title+'</summary>'));
  assert.equal((html.match(/<details /gu)??[]).length,2);
  for(const value of ['Atelier public','bonjour@example.test','+33 1 23 45 67 89','OVH SAS','2 rue Kellermann','1007']) assert.ok(html.includes(value));
  assert.ok(html.includes('www.edpb.europa.eu'));assert.doesNotMatch(html,/www.cnil.fr|Google Maps|iNrCy|undefined|null/u);
  const foreign=render({...project,legalProfile:{address:'Rue de France, Bruxelles, Belgique'}},false);
  assert.doesNotMatch(foreign,/www.cnil.fr/u);
  assert.doesNotMatch(render({...project,legalProfile:{address:'Rue de France'}},false),/www.cnil.fr/u);
  assert.doesNotMatch(render({...project,legalProfile:{address:'Bruxelles, Belgique',vat:'FR12345678901'}},false),/www.cnil.fr/u);
  for(const legalProfile of [{address:'2 rue Exemple, 59000 Lille, France'},{vat:'FR 12 345 678 901'}]){
   assert.ok(render({...project,legalProfile},false).includes('www.cnil.fr/fr/plaintes'));
  }
 }
});

test('only explicit publisher fields, contacts and real embedded components are described',()=>{
 const project={...seed,language:'en',legalProfile:{publisher:'A & B',form:'SAS',address:'Lille, France',registration:'RCS exemple',capital:'10 000 €',
  vat:'FR12345678901',director:'A. Exemple',privacyContact:'privacy@example.test',privacyDetails:'Transfers & safeguards\nFurther details.'}};
 const html=render(project,true);
 for(const field of ['A &amp; B','SAS','Lille, France','RCS exemple','10 000 €','FR12345678901','A. Exemple','privacy@example.test','Transfers &amp; safeguards','Further details.']) assert.ok(html.includes(field));
 assert.ok(html.includes('iNrCy'));assert.doesNotMatch(html,/Google Maps|cookies/iu);
 const mapped=render({...project,pages:[{id:'area'}],serviceAreas:['Lille']},false);
 assert.ok(mapped.includes('Google Maps'));assert.doesNotMatch(mapped,/iNrCy/u);
 assert.doesNotMatch(render({...project,pages:[{id:'area'}],designSystem:'luxe-4',serviceAreas:['Lille']},false),/Google Maps/u);
 assert.doesNotMatch(render({...project,serviceAreas:['Lille']},false),/Google Maps/u);
 assert.doesNotMatch(render({...project,pages:[{id:'area'}],serviceAreas:[]},false),/Google Maps/u);
 const empty=render({...seed,language:'fr',contact:{email:null,phone:null}},false);
 assert.doesNotMatch(empty,/undefined|null|SIREN|contact@example|Paris/u);
 assert.doesNotMatch(render({...project,legalProfile:{privacyDetails:'<script>bad()</script>'}},false),/<script>/u);
});
