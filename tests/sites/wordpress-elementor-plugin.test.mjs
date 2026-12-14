import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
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
])test('Elementor companion: '+label,{skip:probe.error?.code==='ENOENT'?'PHP is not installed; set INRCY_TEST_PHP_BINARY to run this check.':false},()=>{
  const result=JSON.parse(execFileSync(php,[fixture,scenario],{encoding:'utf8',timeout:15000}));assert.deepEqual(result,{ok:true,scenario});
});
