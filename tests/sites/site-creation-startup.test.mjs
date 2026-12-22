import test from 'node:test';
import assert from 'node:assert/strict';
import { modules, ACCOUNT } from './page-selection.fixture.mjs';

function open(canPublish = true) {
  const controller = new AbortController();
  const {signal} = controller;
  const abort = () => controller.abort();
  const calls = [];
  let resolve;
  const direct = new Promise(done=>{resolve=done;});
  const check = (name, id, request) => {
    assert.equal(id, ACCOUNT);
    assert.equal(request, signal);
    calls.push(name);
  };
  const {startSiteCreationReads} = modules({
    './siteDirectClient':{readDirectSiteState(id, request){check('direct',id,request);return direct;}},
    './siteDraftRecoveryClient':{async readSiteDraftRecovery(id, request, first){
      check('draft',id,request);
      assert.equal(first,canPublish?direct:null);
      await first;
      return 'draft';
    }},
    './siteGenerationRecoveryClient':{async readSiteGenerationJournal(id, request){check('journal',id,request);throw Error('offline');}},
  })('app/dashboard/sites/siteCreationStartup.ts');
  return {startup:startSiteCreationReads(ACCOUNT,signal,canPublish),calls,resolve,abort,direct};
}

test('one publication read at startup, scoped to the current account and consumed only once',async()=>{
  const {startup,calls,resolve,direct}=open();
  assert.deepEqual(calls,['direct','draft','journal']);
  assert.equal(startup.availableFor(ACCOUNT,true),true);
  assert.equal(startup.availableFor('other',true),false);
  assert.equal(startup.availableFor(ACCOUNT,false),false);
  assert.equal(startup.directForPreview('other'),null);
  assert.equal(startup.takeRecovery('other'),null);
  assert.equal(startup.directForPreview(ACCOUNT),direct);
  assert.equal(startup.directForPreview(ACCOUNT),null);
  const first=startup.takeRecovery(ACCOUNT);
  assert.equal(first.direct,null);
  assert.equal(startup.availableFor(ACCOUNT,true),false);
  assert.equal(startup.takeRecovery(ACCOUNT),null);
  resolve(null);
  const [draft,journal]=await first.recovery;
  assert.deepEqual(draft,{status:'fulfilled',value:'draft'});
  assert.equal(journal.status,'rejected');
});

test('opening a recovered cloud copy instead of a local preview can reuse the same first read',async()=>{
  const {startup,resolve,direct}=open();
  const first=startup.takeRecovery(ACCOUNT);
  assert.equal(first.direct,direct);
  assert.equal(startup.directForPreview(ACCOUNT),null);
  resolve(null);
  assert.equal((await first.recovery)[0].status,'fulfilled');
});

test('no publication read without access and no stale recovery after leaving the workspace',async()=>{
  const {startup,calls,abort}=open(false);
  assert.deepEqual(calls,['draft','journal']);
  assert.equal(startup.availableFor(ACCOUNT,true),false);
  assert.equal(startup.availableFor(ACCOUNT,false),true);
  abort();
  assert.equal(startup.availableFor(ACCOUNT,false),false);
  assert.equal(startup.directForPreview(ACCOUNT),null);
  assert.equal(startup.takeRecovery(ACCOUNT),null);
});

test('a concurrent opening draft cannot supersede a pending publication, including when its GET fails',async()=>{
  const {signal}=new AbortController();
  for(const fails of [false,true]){
    const calls=[];
    const first=Promise.withResolvers();
    const {readSiteDraftRecovery}=modules({
      './siteDirectClient':{async readSavedDirectLaunch(account,request,initial){
        assert.equal(account,ACCOUNT);assert.equal(request,signal);assert.equal(initial,first.promise);
        calls.push('direct');return initial;
      }},
      './sitePreflightDraftClient':{async readSavedSitePreflight(account,request){
        assert.equal(account,ACCOUNT);assert.equal(request,signal);calls.push('draft');
        if(fails)throw Error('offline');
        return {project:{id:'old'}};
      }},
      './siteCreateClient':{createSiteLaunchIntent:accountId=>({accountId})},
    })('app/dashboard/sites/siteDraftRecoveryClient.ts');
    const pending=readSiteDraftRecovery(ACCOUNT,signal,first.promise);
    assert.deepEqual(calls.sort(),['direct','draft']);
    first.resolve({directIntent:{status:'pending'},project:{id:'accepted'},publicationRequested:true});
    const saved=await pending;
    assert.equal(saved.project.id,'accepted');
    assert.equal(saved.publicationRequested,true);
    assert.equal(calls.length,2);
  }
});
