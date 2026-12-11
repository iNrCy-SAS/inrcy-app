import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),BASE=process.env.INRCY_TEST_REPO??ROOT;
const locales=['fr-FR','en-GB','de-DE','es-ES','it-IT','nl-NL','pt-PT','th-TH','zh-CN'];
const changed=new Set(['quickTitle','quickGenerate','quickPublishing','quickPublished','directProviderLabel','directLaunchLead','directTechnicalNote','directPublishError','availability','helpCreate','helpAvailability','sharedDescription','importDescription','helpImport','fileImportLead','importStep3','fileImportConfirmAdaptation','directStagePublishing','directSiteReady','quickStageWordPress','quickWordPressReady']);
test('nine creation catalogues agree and preserve existing management, image credits and offer copy',()=>{
 let keys;
 for(const locale of locales){
  const file=`messages/${locale}/dashboard.json`,current=JSON.parse(fs.readFileSync(path.join(ROOT,file),'utf8')),previous=JSON.parse(fs.readFileSync(path.join(BASE,file),'utf8'));
  assert(current.siteWorkspace&&previous.siteWorkspace,locale);const actualKeys=Object.keys(current.siteWorkspace).sort();if(keys)assert.deepEqual(actualKeys,keys,locale);else keys=actualKeys;
  for(const key of changed)if(!key.startsWith('quickStageWordPress')&&!key.startsWith('quickWordPressReady'))assert.equal(typeof current.siteWorkspace[key],'string',`${locale} ${key}`);
  assert.equal(current.siteWorkspace.quickStageWordPress,undefined);assert.equal(current.siteWorkspace.quickWordPressReady,undefined);
  for(const key of new Set([...Object.keys(previous.siteWorkspace),...actualKeys]))if(!changed.has(key))assert.deepEqual(current.siteWorkspace[key],previous.siteWorkspace[key],`${locale} preserved ${key}`);
  delete current.siteWorkspace;delete previous.siteWorkspace;assert.deepEqual(current,previous,`${locale} other product areas`);
 }
});
