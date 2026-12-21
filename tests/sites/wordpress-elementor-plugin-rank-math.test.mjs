import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const php=process.env.INRCY_TEST_PHP_BINARY||process.env.INRCY_PHP_BIN||'php';
const probe=spawnSync(php,['--version'],{encoding:'utf8'});
const fixture=fileURLToPath(new URL('./wordpress-elementor-plugin-rank-math.fixture.php',import.meta.url));
for(const scenario of ['private','inactive','protected','diagnostics','apply-undo','validation','conflicts','rollback'])test('Rank Math companion: '+scenario,{skip:probe.error?.code==='ENOENT'?'PHP is not installed; set INRCY_TEST_PHP_BINARY.':false},()=>{
  const result=JSON.parse(execFileSync(php,[fixture,scenario],{encoding:'utf8',timeout:15000}));assert.deepEqual(result,{ok:true,scenario});
});
