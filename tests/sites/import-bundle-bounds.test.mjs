import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {modules,ACCOUNT,convertApproved} from './import-ai.fixture.mjs';
const previous=process.env.INRCY_CREDENTIALS_SECRET;
before(()=>{process.env.INRCY_CREDENTIALS_SECRET='local-test-only-import-provenance-secret';});
after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});
test('a bounded approved project above the old 256KiB intake keeps one hash and never exports its private provenance',async()=>{
 const load=modules(),p=(await convertApproved(load)).converted.project;
 delete p.importSource;delete p.seo;
 const original=p.pages[0];p.pages=['home','services','about','approach','faq','contact'].map(id=>({id,title:'Projet',sections:Array.from({length:6},()=>({...original.sections[0],title:'Projet',body:'庭'.repeat(800),items:Array.from({length:6},()=> '庭'.repeat(100))}))}));
 const approved=load('lib/sites/siteImportProvenance.ts').attestSiteImport(p,ACCOUNT,'a'.repeat(64));
 const canonical=load('lib/sites/generatedProject.ts').parseGeneratedSite(approved);assert.ok(canonical);
 const size=Buffer.byteLength(JSON.stringify(canonical),'utf8');assert.ok(size>262144&&size<=500000,String(size));
 assert.equal(load('lib/sites/siteProjectLimits.ts').SITE_PROJECT_MAX_BYTES,500000);
 const bundle=load('lib/sites/siteStaticBundle.ts').buildStaticSiteBundle({project:canonical,baseUrl:'https://atelier.example.test/',indexable:false,siteId:'10000000-0000-4000-8000-000000000001',publicationId:'20000000-0000-4000-8000-000000000002',version:1});
 assert.equal(bundle.pages.length,6);assert.ok(bundle.files.every(f=>Buffer.byteLength(f.content,'utf8')<=256*1024));assert.ok(bundle.files.reduce((sum,f)=>sum+Buffer.byteLength(f.content,'utf8'),0)<=1024*1024);
 const output=bundle.files.map(f=>f.content).join('\n');assert.ok(!output.includes(canonical.importSource.signature));assert.ok(!output.includes('"importSource"'));assert.ok(!output.includes('"approvedAt"'));
});
test('oversized facts or added raw source fields are rejected rather than clipped into an approval',async()=>{
 const load=modules(),p=(await convertApproved(load)).converted.project,parse=load('lib/sites/siteImportProvenanceContracts.ts').parseSiteImportSource;
 const raw=structuredClone(p.importSource);raw.facts.pages[0].sections[0].body='x'.repeat(1201);assert.equal(parse(raw),null);
 const html=structuredClone(p.importSource);html.facts.pages[0].sections[0].html='<script>not approved</script>';assert.equal(parse(html),null);
});
