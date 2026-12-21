import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const php=process.env.INRCY_TEST_PHP_BINARY||process.env.INRCY_PHP_BIN||'php';
const probe=spawnSync(php,['--version'],{encoding:'utf8'});
const fixture=fileURLToPath(new URL('./wordpress-companion-spacing.fixture.php',import.meta.url));
for(const scenario of ['permissions','validation','scope','extended','overlap','undo','concurrent','storage','public']){
  test('Companion spacing – '+scenario,{skip:probe.error?.code==='ENOENT'?'Set INRCY_TEST_PHP_BINARY for PHP tests.':false},()=>{
    const data=JSON.parse(execFileSync(php,[fixture,scenario],{encoding:'utf8',timeout:15000}));
    assert.equal(data.ok,true);assert.equal(data.scenario,scenario);
    if(scenario==='overlap'){
      const s='[data-elementor-id="12"] .elementor-widget[data-id="heading1"]:not([data-elementor-id="12"] [data-elementor-id] *)';
      assert.equal(data.css,s+'{margin-bottom:24px!important;margin-block-end:24px!important;height:auto!important;max-height:none!important}'
        +s+'>.elementor-widget-container{height:auto!important;max-height:none!important}'
        +s+'+.elementor-widget:not([data-elementor-id]){margin-top:0!important;margin-block-start:0!important}');
      assert.doesNotMatch(data.css,/icon1|other|dynamic|@import|url\(/i);
    }
  });
}
