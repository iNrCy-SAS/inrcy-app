import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const php=process.env.INRCY_TEST_PHP_BINARY||process.env.INRCY_PHP_BIN||'php';
const probe=spawnSync(php,['--version'],{encoding:'utf8'});
const fixture=fileURLToPath(new URL('./wordpress-companion-native-seo.fixture.php',import.meta.url));
for(const scenario of ['permissions','validation','apply-undo','title-support','concurrency','storage','conflicts','front','visibility','buffers']){
  test('Native SEO companion – '+scenario,{skip:probe.error?.code==='ENOENT'?'Set INRCY_TEST_PHP_BINARY to run the PHP fixture.':false},()=>{
    const output=execFileSync(php,[fixture,scenario],{encoding:'utf8',timeout:15000});
    assert.deepEqual(JSON.parse(output),{ok:true,scenario});
  });
}
