import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {modules, ACCOUNT, OTHER, SiteApiError} from './import-ai.fixture.mjs';
import {publishedLegacyProject} from './published-site.fixture.mjs';
const access={accountId:ACCOUNT,actorId:OTHER,canManageInfrastructure:false};
const request=new Request('https://studio.example/api/sites/drafts');
const denied={code:'SITE_IMPORT_REFINEMENT_UNAVAILABLE',status:409};

test('a valid historical signature cannot save, start hosting or start a previously unissued pending publication',async()=>{
  const project=publishedLegacyProject(),lookup=[];
  const load=modules({'./access':{SiteApiError,siteId:v=>v},'./creationAccess':{requireSiteCreationAccess:async()=>access},
    './sitePublishedImport':{readPublishedSiteImport:async(a,id)=>{lookup.push(id);assert.equal(a,access);return null;}},
    './siteAdminDatabase':{siteAdminDatabase:{rpc:()=>assert.fail('an unpublished archive reached the draft writer')}},
    './siteImages':{},'./siteStaticHost':{selectStaticHost:()=>assert.fail('a new host was selected')},'./siteStaticStore':{readStaticState:async()=>({site:null,publication:null})},
    './siteStaticBundle':{},'@/lib/multicompte/server':{},'./adminPilotAccess':{},'./siteProfessionalCreation':{},'./siteStaticNewsIssuer':{}});
  const parser=load('lib/sites/generatedProject.ts').parseGeneratedSite;
  const draft={project,projectHash:createHash('sha256').update(JSON.stringify(parser(project))).digest('hex'),domainContext:null,expectedDraftVersion:0,
    draftKey:randomUUID(),prepareKey:randomUUID(),publicationKey:randomUUID()};
  await assert.rejects(load('lib/sites/preflightDrafts.ts').saveSitePreflightDraft(request,draft),denied);
  const direct=load('lib/sites/siteStaticPublishing.ts');
  await assert.rejects(direct.publishStaticSite(request,{project,idempotencyKey:randomUUID(),expectedVersion:0}),denied);
  await assert.rejects(direct.executeStaticPublication({access,site:{},publication:{status:'pending',publish_started:false,project},signal:request.signal,
    revalidate:async()=>assert.fail('a rejected publication was retried')}),denied);
  assert.deepEqual(lookup,[project.id,project.id,project.id]);
});
