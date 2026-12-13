import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const baseline = process.env.INRCY_TEST_REPO ?? root;
const locales = ['fr-FR', 'en-GB', 'de-DE', 'es-ES', 'it-IT', 'nl-NL', 'pt-PT', 'th-TH', 'zh-CN', 'tr-TR'];
const generation = ['Ready', 'Next', 'Pending', 'Loading', 'Unavailable', 'Period'].map(state => 'siteGlobalGeneration' + state);
const media = ['Title', 'Lead', 'Apply'].map(action => 'siteMedia' + action);
const editControls = ['siteCreditsUnlimited', 'siteGlobalUnlimitedReady', 'siteUnlimitedRebuildMode', 'siteImagePrepare', 'siteEditsRemaining', 'siteEditsRecharge', 'siteEditsExhausted', 'siteEditManual',
 'siteManualItems', 'siteManualActionLabel', 'siteManualActionLink', 'siteEditAi', 'siteGlobalInsufficientCredits', 'siteEditCreditCost'];
const retired = /^(?:fileImport|overviewImport|import(?:Media|Compose|Step|Tag$|Title$|Description$)|helpImport$|tab_import$|quickStageWordPress$|quickWordPressReady$)/;
const changed = new Set([
 'heroDescription', 'chooseDescription', 'quickTitle', 'quickGenerate', 'quickPublishing', 'quickPublished',
 'directProviderLabel', 'directLaunchLead', 'directTechnicalNote', 'directPublishError', 'availability', 'helpCreate',
 'helpAvailability', 'sharedDescription', 'directStagePublishing', 'directSiteReady', ...generation, ...media, ...editControls
]);

test('ten catalogues offer native creation and WordPress, preserve media and report full generation availability', () => {
 let keys;
 for (const locale of locales) {
  const file = 'messages/' + locale + '/dashboard.json';
  const {siteWorkspace: current, ...other} = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  const {siteWorkspace: previous, ...otherBefore} = JSON.parse(fs.readFileSync(path.join(baseline, file), 'utf8'));
  const actual = Object.keys(current).sort();
  if (keys) assert.deepEqual(actual, keys, locale);
  keys = actual;
  assert.deepEqual(actual.filter(key => retired.test(key)), [], locale + ' retired paths');
  for (const key of [...changed, 'overviewCreateAction', 'overviewConnectAction', 'mediaSimpleAttach', 'imagesPhotos']) {
   assert.ok(typeof current[key] === 'string' && current[key].trim(), locale + ' ' + key);
  }
  assert.equal(current.siteGlobalGenerationNext.match(/\{date\}/g)?.length, 1, locale + ' date');
  for (const key of generation.filter(key => key !== 'siteGlobalGenerationNext')) assert.doesNotMatch(current[key], /[{}]/);
  assert.match(current.siteGlobalGenerationPeriod, /30/, locale + ' account interval');
  for (const amount of ['50','40','1']) assert.ok(current.siteGlobalGenerationPeriod.includes(amount), locale + ' included credits and prices');
  assert.deepEqual(current.siteEditsRemaining.match(/\{\w+\}/g)?.sort(), ['{remaining}', '{total}']);
  assert.deepEqual(current.siteEditsRecharge.match(/\{\w+\}/g), ['{date}']);
  for (const key of new Set([...Object.keys(previous), ...actual])) {
   if (!changed.has(key) && !retired.test(key)) assert.deepEqual(current[key], previous[key], locale + ' preserved ' + key);
  }
  assert.deepEqual(other, otherBefore, locale + ' other product areas');
 }
});
