import assert from 'node:assert/strict';
import test from 'node:test';
import { modules } from './page-selection.fixture.mjs';

const load=modules();
const {wordPressBlockMap:map}=load('lib/sites/wordpressBlockMap.ts');
const {changeBlock}=load('lib/sites/wordpressBlocks.ts');
const wp=(name,body,attrs='')=>'<!-- wp:'+name+(attrs?' '+attrs:'')+' -->\n'+body+'\n<!-- /wp:'+name+' -->';
const hero='<section class="inrcy-project-section" data-section="hero"><h2>Un atelier</h2><p>Texte <a href="/blog">du blog</a>.</p>'
  +'<ul><li>Conception</li><li>Réalisation</li></ul><a href="/contact?lang=fr&amp;ref=web" class="inrcy-site-cta">Contact<span aria-hidden="true">↗</span></a></section>';

test('iNrCy Custom HTML exposes only movable flow siblings and list items, independently of editable link targets',()=>{
  const raw=wp('html','<main><div class="inrcy-site-sections">'+hero+'</div></main>');
  const index=map(raw);
  assert.deepEqual(index.blocks.map(b=>b.name),['div','section','h2','p','ul','li','li','a']);
  const section=index.blocks.find(b=>b.name==='section');
  assert.equal(raw.slice(section.start,section.end),hero);
  assert.deepEqual(index.blocks.filter(b=>b.parent===section.start).map(b=>b.name),['h2','p','ul','a']);
  const items=index.blocks.filter(b=>b.name==='li');
  assert.equal(items.length,2);
  for (const item of items) {
    assert.equal(item.parent,raw.indexOf('<ul>'));
    assert.equal(item.format,'html');
    assert.throws(()=>changeBlock(raw,index,true,{kind:'add',start:item.start,type:'paragraph',text:'Ad',url:''}));
  }
  assert.equal(changeBlock(raw,index,true,{kind:'up',start:items[1].start}),
    raw.replace('<li>Conception</li><li>Réalisation</li>','<li>Réalisation</li><li>Conception</li>'));
  assert.equal(index.links.length,2);
  assert.equal(index.links[0].href,'/blog');
  assert.equal(index.blocks.some(b=>b.start===index.links[0].start),false);
  const cta=index.links[1];
  assert.equal(cta.href,'/contact?lang=fr&ref=web');
  assert.equal(raw.slice(cta.hrefStart,cta.hrefEnd),'/contact?lang=fr&amp;ref=web');
  assert.match(raw.slice(cta.start,cta.end),/^<a href=[\s\S]*<\/a>$/u);
});

test('native group, list and buttons retain Gutenberg wrappers. No HTML child duplicated in the WordPress map',()=>{
  const paragraph=wp('paragraph','<p>Bienvenue</p>');
  const item=wp('list-item','<li>Ébénisterie</li>');
  const list=wp('list','<ul>'+item+'</ul>');
  const button=wp('button','<div class="wp-block-button"><a href="/contact">Écrire</a></div>');
  const buttons=wp('buttons','<div class="wp-block-buttons">'+button+'</div>');
  const group=wp('group','<div class="wp-block-group">'+[paragraph,list,buttons].join('\n\n')+'</div>');
  const raw=group+'\n\n<!-- wp:spacer /-->';
  const index=map(raw);
  assert.deepEqual(index.blocks.map(b=>b.name),['group','paragraph','list','list-item','buttons','button','spacer']);
  assert.ok(index.blocks.every(b=>b.format==='wp'));
  assert.deepEqual(index.blocks.map(b=>b.parent),[null,0,0,raw.indexOf(list),0,raw.indexOf(buttons),null]);
  assert.equal(raw.slice(index.blocks[3].start,index.blocks[3].end),item);
  assert.equal(index.links.length,1);
});

test('quoted attribute offsets point into unmodified UTF-16 source, including empty alt, absent alt and entities',()=>{
  const image='<IMG title="x > y" SRC = \'https://cdn.example/a.png?a=1&amp;b=2\' alt="Été &amp; août">';
  const next='<img src="/2.jpg" alt="">', last='<img src="/3.jpg"/>';
  const raw='<h2>☀️ 🪵</h2><figure>'+image+'</figure>\n'+next+last;
  const index=map(raw);
  assert.equal(index.media.length,3);
  const [a,b,c]=index.media;
  assert.equal(raw.slice(a.start,a.end),image);
  assert.equal(a.src,'https://cdn.example/a.png?a=1&b=2');
  assert.equal(raw.slice(a.srcStart,a.srcEnd),'https://cdn.example/a.png?a=1&amp;b=2');
  assert.equal(a.alt,'Été & août');
  assert.equal(raw.slice(a.altStart,a.altEnd),'Été &amp; août');
  assert.equal(b.altStart,b.altEnd);
  assert.equal(raw.slice(b.start,b.end),next);
  assert.equal(c.altStart,undefined);
  assert.equal(c.altEnd,undefined);
  assert.equal(raw.slice(c.start,c.end),last);
  assert.deepEqual(index.blocks.map(block=>block.name),['h2','figure','img','img']);
});

test('a protected node also freezes its ancestors but preserves independent siblings',()=>{
  const unsafe='<a href="/admin"><img src="/private.png" alt="Interne"></a>';
  const good=wp('paragraph','<p>Public</p>');
  for (const frozen of [
    wp('query',unsafe),wp('template-part',unsafe),wp('shortcode',unsafe),wp('vendor/widget',unsafe),
    wp('paragraph',unsafe,'{"lock":{"move":true}}'),wp('paragraph',unsafe,'{"metadata":{"bindings":{"url":{}}}}'),
    '<form>'+unsafe+'</form>','<script>'+unsafe+'</script>','<style>'+unsafe+'</style>',
    '<div style="display:none">'+unsafe+'</div>','<section onclick="alert(1)">'+unsafe+'</section>',
    '<iframe>'+unsafe+'</iframe>','[promo]'+unsafe+'[/promo]','<svg><title>Non</title></svg>',
  ]){
    const raw=wp('group','<div>'+frozen+good+'</div>'), index=map(raw);
    assert.deepEqual(index.blocks.map(block=>raw.slice(block.start,block.end)),[good],frozen);
    assert.equal(index.links.length+index.media.length,0,frozen);
  }
});

test('malformed, incomplete or ambiguous block boundaries do not become operation targets',()=>{
  for(const raw of ['<!-- wp:html --><p>A</p>','<!-- wp:paragraph --><p>A</p><!-- /wp:group -->',
    '<a href="/one" href="/two">Ambigu</a>','<li>Orphelin</li>','<img src=unquoted.jpg>',
    '<a href="javascript&#58;void(0)">X</a>', '<div><p>Sans fin', '<img src="data:image/jpeg;base64,abc">']) {
    assert.deepEqual(map(raw),{blocks:[],links:[],media:[]},raw);
  }
});
