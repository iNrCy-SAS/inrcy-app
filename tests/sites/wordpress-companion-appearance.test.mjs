import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const php=process.env.INRCY_TEST_PHP_BINARY||process.env.INRCY_PHP_BIN||'php';
const probe=spawnSync(php,['--version'],{encoding:'utf8'});
const fixture=fileURLToPath(new URL('./wordpress-companion-appearance.fixture.php',import.meta.url));

for(const scenario of ['schema','bounds','scope','boxes','extended','css','undo','storage','public']){
  test('Companion appearance – '+scenario,{skip:probe.error?.code==='ENOENT'?'Set INRCY_TEST_PHP_BINARY for PHP tests.':false},()=>{
    const data=JSON.parse(execFileSync(php,[fixture,scenario],{encoding:'utf8',timeout:15000}));
    assert.equal(data.ok,true);
    assert.equal(data.scenario,scenario);
    if(scenario==='boxes'){
      assert.match(data.css,/\.elementor-widget\[data-id="icon1"\]/);
      assert.match(data.css,/\.elementor-widget\[data-id="image1"\]/);
      assert.doesNotMatch(data.css,/heading1|mixed|global1/);
    }
    if(scenario==='css'){
      const owner='[data-elementor-id="12"]';
      const exclusion=':not('+owner+' [data-elementor-id] *)';
      const selector=owner+' .elementor-widget[data-id="heading1"]'+exclusion;
      const text=':is(.elementor-widget-container,.elementor-heading-title,.elementor-icon-box-title,.elementor-icon-box-description,.elementor-image-box-title,.elementor-image-box-description,p,h1,h2,h3,h4,h5,h6,li,ul,ol,blockquote,span,a,strong,b,em,u,small,mark)'
        +':not(.elementor-icon-box-icon,.elementor-icon-box-icon *,.elementor-image-box-img,.elementor-image-box-img *)';
      assert.equal(data.css,selector+','+selector+'>.elementor-widget-container{background-color:#abcdea!important}'
        +selector+','+selector+' '+text+exclusion+'{color:#112233!important;font-size:24px!important;text-align:center!important;line-height:140%!important}');
      assert.doesNotMatch(data.css,/icon1|other|dynamic|@import|url\(|margin|height:auto|display:none/i);
    }
  });
}
