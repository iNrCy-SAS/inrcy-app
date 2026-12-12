import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNT, require } from './page-selection.fixture.mjs';
import { modules, OTHER } from './import-ai.fixture.mjs';
import { compositionV2 } from './composition-v2.fixture.mjs';
import { artisticProject } from './art-direction.fixture.mjs';

const load=modules(), service=load('lib/sites/siteImportService.ts'), parser=load('lib/sites/generatedProject.ts'), provenance=load('lib/sites/siteImportProvenance.ts');
const html='<html lang="fr"><head><title>Atelier</title></head><body><main><h1>Atelier des rives</h1><p>Nos pièces sont façonnées en bois.</p><h2>Services</h2><p>Découpe et finitions du bois.</p><h2>Contact</h2><p>Écrivez à contact@example.test.</p><img src="photos/argile.png" alt="Matière"><img src="photos/bois.png" alt="Planche"></main></body></html>';
const fixtureKey='local-import-fixture-only-for-unit-testing';
const deps={requireAccess:async()=>({accountId:ACCOUNT,actorId:ACCOUNT}),assertMutation:async()=>null,revalidate:async()=>{},
 normalizeRaster:async bytes=>{const {data,info}=await require('sharp')(bytes).webp().toBuffer({resolveWithObject:true});return {buffer:data,width:info.width,height:info.height};},
 validateProject:parser.parseGeneratedSite,attestApprovedProject:provenance.attestSiteImport,claimBase:async(_access,project)=>project.id};

test('HTML and HTM pass through real extraction, conversion, client validation and editable import provenance',async()=>{
 const previous=process.env.INRCY_CREDENTIALS_SECRET;process.env.INRCY_CREDENTIALS_SECRET=fixtureKey;
 try{
  for(const ext of ['html','htm']){
   const file=new File([html],'atelier.'+ext,{type:'text/html'});
   const request=(action,mapping)=>{const form=new FormData();form.set('file',file);form.set('action',action);if(mapping)form.set('mapping',JSON.stringify(mapping));return new Request('https://app.example.test/api/sites/import',{method:'POST',body:form});};
   const result=await service.importSiteFileWith(request('analyze'),deps);
   const client=load('app/dashboard/sites/siteImportClient.ts'),analysis=client.parseSiteImportAnalysis(result.analysis);
   const mapping=client.initialSiteImportMapping(analysis);mapping.acknowledgements={adaptation:true,omissions:true,contact:true};
   const converted=await service.importSiteFileWith(request('convert',mapping),deps);
   assert.equal(provenance.verifySiteImport(converted.project,ACCOUNT).sourceHash,analysis.sourceHash);
   assert.equal(converted.project.pages.length,3);assert.ok(converted.project.pages.every(page=>page.sections.some(section=>section.body.trim())));
   const rendered=compositionV2({...converted.project,artDirection:artisticProject('editorial').artDirection});
   const edited={...rendered,pages:rendered.pages.map((page,i)=>i? page : {...page,sections:page.sections.map((s,j)=>j?s:{...s,body:'Nous façonnons des pièces en bois.',presentation:{background:'#eeeeee'}})})};
   assert.ok(parser.parseGeneratedSite(edited));assert.deepEqual(provenance.verifySiteImport(edited,ACCOUNT),converted.project.importSource);
   assert.throws(()=>provenance.verifySiteImport(edited,OTHER));
  }
 }finally{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;}
});
