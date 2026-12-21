import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {modules} from './page-selection.fixture.mjs';
const php=process.env.INRCY_TEST_PHP_BINARY||process.env.INRCY_PHP_BIN||'php';
const probe=spawnSync(php,['--version'],{encoding:'utf8'});
const fixture=fileURLToPath(new URL('./wordpress-elementor-plugin.fixture.php',import.meta.url));
for(const [scenario,label]of[
  ['registration','REST field stays private and reports ordered static leaves with an opaque revision'],
  ['preserve','nested rich text and atomic fields preserve markup, whitespace, links, IDs and all other settings'],
  ['permissions','editing and publishing capabilities, route types and existing editor locks are enforced'],
  ['conflicts','stale or concurrent data, title, status and modification changes cannot overwrite the current version'],
  ['invalid','duplicates, dynamic settings, unexpected properties, oversized text and injection are refused or escaped'],
  ['atomic','only safe explicit string/html-v3 atomic wrappers can be changed'],
  ['repeaters','identical row labels, rich text and row reordering use exact IDs and fresh revisions'],
  ['catalogue','only known controls are exposed, including nested widgets, testimonials, slides and price labels'],
  ['protected','locked trees, ambiguous IDs, inherited bindings and duplicate JSON members fail closed'],
  ['inline','a heading split by a city span keeps its three identities, markup and whitespace after saving'],
])test('Elementor companion: '+label,{skip:probe.error?.code==='ENOENT'?'PHP is not installed; set INRCY_TEST_PHP_BINARY to run this check.':false},()=>{
  const result=JSON.parse(execFileSync(php,[fixture,scenario],{encoding:'utf8',timeout:15000}));assert.deepEqual(result,{ok:true,scenario});
});

const load=modules();
const {readElementorProjection,serializeElementorItems,elementorChanges}=load('lib/sites/wordpressElementor.ts');
const {wordPressElementorAiSnapshot}=load('lib/sites/wordpressElementorAiCapabilities.ts');
const revision='a'.repeat(64);
const repeated=[
  {key:'list:text__rowA:0',text:'Même nom',widgetType:'icon-list',row:1},
  {key:'list:text__rowB:0',text:'Même nom',widgetType:'icon-list',row:2},
  {key:'faq:tab_content__No_3-2:1',text:'FAQ & informations',widgetType:'accordion',row:3},
  {key:'head:title:0',text:'Avant',widgetType:'heading'},
  {key:'old:editor:0',text:'Ancienne version'},
];
const projected=items=>({version:1,revision,items});
const aiDoc=items=>({editor:{kind:'elementor'},editableFields:['content'],content:{raw:serializeElementorItems(items)},elementor:{revision,items}});

test('Elementor text metadata survives reading but only exact keys and changed strings can be submitted',()=>{
  const snapshot=readElementorProjection(projected(repeated.map(item=>({...item,link:'https://example.test/hidden',_id:'bad',price:99}))));
  assert.deepEqual(snapshot,{revision,items:repeated});
  assert.deepEqual(wordPressElementorAiSnapshot(aiDoc(snapshot.items)),snapshot);
  const before=serializeElementorItems(snapshot.items);
  assert.doesNotMatch(before,/widgetType|_id|https:|price|row=|accordion/);
  const next=before.replace('rowB:0">Même nom','rowB:0">Un autre nom');
  assert.deepEqual(elementorChanges(snapshot.items,next),[{key:'list:text__rowB:0',text:'Un autre nom'}]);
  assert.equal(elementorChanges(snapshot.items,next.replace('rowB:0','rowA:0')),null);
  assert.equal(elementorChanges(snapshot.items,next.replace('rowB:0','rowZ:0')),null);
  assert.equal(elementorChanges(snapshot.items,next.replace('Un autre nom','[shortcode]')),null);
  assert.equal(elementorChanges(snapshot.items,next.replace('Un autre nom','{{tag}}')),null);
});

test('Elementor projection rejects invalid repeaters, malformed metadata, duplicate keys and mixed-up rows',()=>{
  for(const patch of [
    {key:'list:text__rowA:0'},{key:'list:text:0'},{key:'list:text__:0'},{key:'list:text__'+('x'.repeat(33))+':0'},
    {widgetType:'<script>'},{widgetType:undefined},{widgetType:{}},{row:0},{row:'2'},{row:1001},{row:1.5},{row:undefined},
  ]){
    const items=[repeated[0],{...repeated[1],...patch}];
    assert.equal(readElementorProjection(projected(items)),undefined,JSON.stringify(patch));
    assert.equal(wordPressElementorAiSnapshot(aiDoc(items)),null,JSON.stringify(patch));
  }
});
