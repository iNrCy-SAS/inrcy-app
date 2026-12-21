import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const php=process.env.INRCY_TEST_PHP_BINARY||process.env.INRCY_PHP_BIN||'php';
const probe=spawnSync(php,['--version'],{encoding:'utf8'});
const fixture=fileURLToPath(new URL('./wordpress-companion-structure.fixture.php',import.meta.url));
for(const scenario of ['permissions','selection','hierarchy','elementor','incompatible','images','classic-media','editor-media','links','recovery','storage','conflicts']){
  test('Companion structure – '+scenario,{skip:probe.error?.code==='ENOENT'?'Set INRCY_TEST_PHP_BINARY for PHP tests.':false},()=>{
    const text=execFileSync(php,[fixture,scenario],{encoding:'utf8',timeout:15000});
    assert.deepEqual(JSON.parse(text),{ok:true,scenario});
  });
}
