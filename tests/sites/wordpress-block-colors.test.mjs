import test from 'node:test';
import assert from 'node:assert/strict';
import {modules} from './page-selection.fixture.mjs';

const load=modules({'@/lib/sites/wordpress':{WordPressConnectorError:class extends Error{}}});
const {wordPressBlockMap}=load('lib/sites/wordpressBlockMap.ts');
const {changeBlock,isBlockOperation,canColorBlock}=load('lib/sites/wordpressBlocks.ts');
const {validateWordPressContentPatch}=load('lib/sites/wordpressContent.ts');
const page=raw=>({editor:{kind:raw.includes('<!-- wp:')?'gutenberg':'classic'},editableFields:['content'],content:{raw}});
const validate=(raw,next,operation,reverse=false)=>validateWordPressContentPatch(page(raw),{content:next},undefined,{operation,reverse});
const color=(start=0,target='text',color='#De4F19')=>({kind:'color',start,target,color});
function change(raw,op){
  return changeBlock(raw,wordPressBlockMap(raw),raw.includes('<!-- wp:'),op);
}
function verify(raw,op,expected){
  const block=wordPressBlockMap(raw).blocks.find(item=>item.start===op.start);
  assert.ok(block && canColorBlock(raw,block,op.target));
  assert.equal(change(raw,op),expected);
  assert.deepEqual(validate(raw,expected,op),{content:expected});
  assert.deepEqual(validate(expected,raw,op,true),{content:raw});
  assert.throws(()=>validate(raw,expected+'!',op),{code:'WP_CONTENT_MARKUP_CHANGE_REFUSED'});
}

test('HTML colors preserve the selected element, links, UTF-16 offsets and styles outside the declaration',()=>{
  const raw='<!-- wp:html -->\r\n<section class="inrcy-project-section"><h2>🍒 Fruits</h2><a href="/x?y=1&amp;z=2" style="margin:2px; color: red; font-size:12px">Commander</a></section>\r\n<!-- /wp:html -->';
  verify(raw,color(raw.indexOf('<h2>'),'background'),raw.replace('<h2>','<h2 style="background-color:#De4F19">'));
  verify(raw,color(raw.indexOf('<a ')),raw.replace('color: red','color: #De4F19'));
  verify('<p>Contact</p>',color(),'<p style="color:#De4F19">Contact</p>');
});

test('native headings keep their level, anchor, unrelated typography, markup and custom classes',()=>{
  const raw='<!-- wp:heading {"level":3,"anchor":"nous","style":{"typography":{"fontSize":"24px"}}} -->\n<h3 class="wp-block-heading" id="nous" style="font-size:24px">À <em>propos</em></h3>\n<!-- /wp:heading -->';
  verify(raw,color(),raw.replace('}}}', '},"color":{"text":"#De4F19"}}}').replace('wp-block-heading"', 'wp-block-heading has-text-color"').replace('24px">','24px;color:#De4F19">'));
});

test('native palette replacement and subsequent color changes keep both comment and rendered paragraph consistent',()=>{
  const raw='<!-- wp:paragraph {"textColor":"base"} --><p class="has-base-color has-text-color">Notre métier</p><!-- /wp:paragraph -->';
  const next='<!-- wp:paragraph {"style":{"color":{"text":"#De4F19"}}} --><p class="has-text-color" style="color:#De4F19">Notre métier</p><!-- /wp:paragraph -->';
  verify(raw,color(),next);
  verify(next,color(0,'text','#000000'),next.replaceAll('#De4F19','#000000'));
  verify(next,color(0,'background','#ffffff'),next.replace('"}}}', '","background":"#ffffff"}}}').replace('has-text-color"', 'has-text-color has-background"').replace('color:#De4F19"', 'color:#De4F19;background-color:#ffffff"'));
});

test('native buttons apply the color only to the inner link',()=>{
  const raw='<!-- wp:buttons --><div class="wp-block-buttons"><!-- wp:button --><div class="wp-block-button"><a class="wp-block-button__link wp-element-button" href="/contact">Écrivez-nous</a></div><!-- /wp:button --></div><!-- /wp:buttons -->';
  verify(raw,color(raw.indexOf('<!-- wp:button -->'),'background'),raw.replace('wp:button -->','wp:button {"style":{"color":{"background":"#De4F19"}}} -->').replace('wp-element-button','has-background wp-element-button').replace('href="/contact"','href="/contact" style="background-color:#De4F19"'));
});

test('unsafe color values, ambiguous style overrides, locked blocks and unsupported markup are rejected',()=>{
  for(const value of ['#ff','red','#ffffff;position:absolute',' #ffffff','#ffffff00',null,{}]) assert.equal(isBlockOperation(color(0,'text',value)),false);
  assert.equal(isBlockOperation(color(0,'style')),false);
  assert.equal(isBlockOperation({...color(),html:'unsafe'}),false);
  for(const raw of ['<p style="color:red!important">A</p>','<p style="color:red;color:green">A</p>','<p style="color:red" style="color:green">A</p>',
    '<!-- wp:paragraph {"lock":{"remove":true}} --><p>A</p><!-- /wp:paragraph -->',
    '<!-- wp:heading {"level":4} --><h2 class="wp-block-heading">A</h2><!-- /wp:heading -->',
    '<!-- wp:paragraph {"textColor":"dark"} --><p>A</p><!-- /wp:paragraph -->',
    '<!-- wp:paragraph --><p>A</p><p>B</p><!-- /wp:paragraph -->']){
    assert.throws(()=>change(raw,color()),/WP_CONTENT_MARKUP_CHANGE_REFUSED/u,raw);
  }
  assert.throws(()=>change('<p style="background:red">A</p>',color(0,'background')),/WP_CONTENT_MARKUP_CHANGE_REFUSED/u);
});
