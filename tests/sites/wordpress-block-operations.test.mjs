import test from 'node:test';
import assert from 'node:assert/strict';
import { modules, require } from './page-selection.fixture.mjs';

const {parseFragment}=require('parse5');
const load=modules({'@/lib/sites/wordpress':{WordPressConnectorError:class extends Error{}}});
const {wordPressBlockMap}=load('lib/sites/wordpressBlockMap.ts');
const {changeBlock,isBlockOperation,canReplaceSource}=load('lib/sites/wordpressBlocks.ts');
const {validateWordPressContentPatch}=load('lib/sites/wordpressContent.ts');
const wrap=(name,body,options='')=>'<!-- wp:'+name+options+' -->\n'+body+'\n<!-- /wp:'+name+' -->';
const first=wrap('paragraph','<p>🏡 Accueil</p>');
const second=wrap('heading','<h2 class="wp-block-heading">Nos services</h2>');
const third=wrap('paragraph','<p>Notre atelier</p>');
const original=[first,second,third].join('\r\n\r\n');
const move={kind:'up',start:original.indexOf(second)};
const add=(type,text,url='',start=-1)=>({kind:'add',start,type,text,url});
const change=(raw,operation)=>changeBlock(raw,wordPressBlockMap(raw),raw.includes('<!-- wp:'),operation);
const deny=(raw,operation)=>assert.throws(()=>change(raw,operation),/WP_CONTENT_MARKUP_CHANGE_REFUSED/u);
const page=raw=>({editor:{kind:raw.includes('<!-- wp:')?'gutenberg':'classic'},editableFields:['content'],content:{raw}});
const validate=(raw,next,operation,reverse=false)=>validateWordPressContentPatch(page(raw),{content:next},undefined,{operation,reverse});
const alterImage=(raw,url,text)=>({kind:'image',url,text,start:raw.indexOf('<img')});

test('Gutenberg operations use source offsets, preserve separators and derive their inverse exactly',()=>{
  const expected=[second,first,third].join('\r\n\r\n');
  assert.equal(change(original,move),expected);
  assert.equal(change(original,{kind:'down',start:0}),expected);
  assert.deepEqual(validate(original,expected,move),{content:expected});
  assert.deepEqual(validate(expected,original,move,true),{content:original});
  const remove={kind:'remove',start:move.start};
  const removed=change(original,remove);
  assert.equal(removed,original.replace(second,''));
  assert.deepEqual(validate(removed,original,remove,true),{content:original});
  assert.throws(()=>validate(expected,original.replace('atelier','magasin'),move,true),{code:'WP_CONTENT_MARKUP_CHANGE_REFUSED'});
  assert.throws(()=>validateWordPressContentPatch(page(original),{content:expected},{operation:{},reverse:false},{operation:move,reverse:false}),
    {code:'WP_CONTENT_EDITOR_UNSUPPORTED'});
  deny(original,{kind:'up',start:0});
  deny(original,{kind:'down',start:original.indexOf(third)});
  deny(original,{kind:'remove',start:move.start+1});
  deny(first,{kind:'remove',start:0});
});

test('HTML edits stay within one parent and cannot cross a protected block or locked subtree',()=>{
  const html='<section><p>A</p>\n<p>B</p></section><section><p>C</p></section>';
  assert.equal(change(html,{kind:'up',start:html.indexOf('<p>B')}),html.replace('<p>A</p>\n<p>B</p>','<p>B</p>\n<p>A</p>'));
  deny(html,{kind:'down',start:html.indexOf('<p>B')});
  deny(html,{kind:'remove',start:html.indexOf('<p>C')});
  for (const boundary of [wrap('shortcode','[form]'),wrap('paragraph','<p>Secret</p>',' {"lock":{"move":true}}'),
    '<section><form><p>Secret</p></form></section>','[restricted]<p>Secret</p>[/restricted]']) {
    const raw=first+'\n'+boundary+'\n'+second;
    deny(raw,{kind:'down',start:0});
    deny(raw,{kind:'remove',start:raw.indexOf(boundary)});
  }
});

test('new paragraphs, headings, buttons and images use escaped text and preserve WordPress block delimiters',()=>{
  const text='Été & bois "massif" <em>fin</em> <!-- /wp:paragraph -->';
  const url='https://atelier.example/photo?a=bois&b=chene';
  for(const type of ['paragraph','heading','button','image']){
    const op=add(type,text,['button','image'].includes(type)?url:'',0);
    const updated=change(original,op);
    assert.ok(updated.startsWith(first+'\n\n<!-- wp:'+(type==='button'?'buttons':type)+' -->'));
    assert.ok(updated.endsWith(original.slice(first.length)));
    assert.ok(updated.includes('Été &amp; bois &quot;massif&quot; &lt;em&gt;fin&lt;/em&gt; &lt;!-- /wp:paragraph --&gt;'));
    if(op.url) assert.ok(updated.includes('a=bois&amp;b=chene'));
    assert.deepEqual(validate(updated,original,op,true),{content:original});
  }
  const classic='<p>Accueil</p>  ';
  assert.equal(change(classic,add('paragraph','Plus de détails')),'<p>Accueil</p>\n\n<p>Plus de détails</p>  ');
  const mixed=wrap('html','<div><p>Présentation</p></div>');
  const op=add('paragraph','Suite','',mixed.indexOf('<p>'));
  assert.equal(change(mixed,op),mixed.replace('</p>','</p>\n\n<p>Suite</p>'));
});

test('links change only a known href, leave titles intact and reject active or ambiguous targets',()=>{
  const raw='<p>Voir <a title="Voir nos services" href=\'/lien\'>notre atelier</a>.</p>';
  const link=url=>({kind:'link',start:raw.indexOf('<a'),url});
  for (const url of ['/contact','#devis','mailto:a@atelier.example','tel:+33123456789','https://atelier.example/offres?a=b&c=d']) {
    const result=change(raw,link(url));
    assert.equal(result,raw.replace('/lien',url.replace('&','&amp;')));
    assert.deepEqual(validate(result,raw,link(url),true),{content:raw});
  }
  for(const url of ['javascript:alert(1)','data:text/html,test','http://atelier.example','//other.example','/\\other.example',
    'https://a:b@atelier.example/','/foo"onclick="test','/foo\nbar','/foo[code]','', 'mailto:no-domain@','tel:+33oops']) {
    deny(raw,link(url));
  }
  deny(raw,{...link('/contact'),start:0});
  deny('<a href="/first" href="/second">Lien</a>',{kind:'link',start:0,url:'/contact'});
});

test('image replacement preserves all other bytes and can add alt or explicitly mark an image as decorative',()=>{
  const url='https://atelier.example/bois?a=1&b=2';
  for(const src of ['<img src="/a.png" width="600">','<img alt="ancien" width="600" src="/a.png">',
    '<img src="/a.png" width="600" alt="ancien">']) {
    const op=alterImage(src,url,'Bois "clair" & chêne');
    const result=change(src,op), node=parseFragment(result).childNodes[0];
    assert.deepEqual(Object.fromEntries(node.attrs.map(a=>[a.name,a.value])),{width:'600',alt:op.text,src:url});
    assert.deepEqual(validate(result,src,op,true),{content:src});
    deny(src,alterImage(src,'javascript:alert(1)','test'));
    deny(src,alterImage(src,'mailto:a@test.example','test'));
  }
  const bare='<img src="/a.png">';
  assert.match(change(bare,alterImage(bare,'/a.png','')),/\balt=""/u);
});

test('a simple WordPress image can be replaced without inheriting the old media ID, URLs or responsive candidates',()=>{
  const replacement='/nouvelle.png?taille=large&theme=bois';
  for (const [image,attrs,saved] of [
    ['<img src="/a.png"/>',' {"id":41}',''],
    ['<img src="/a.png" class="wp-image-41" alt="Avant" srcset="/a.png 1x, /b.png 2x" sizes="80vw"/>',
      ' {"id":41,"sizeSlug":"large","linkDestination":"none"}',' {"sizeSlug":"large","linkDestination":"none"}'],
    ['<img src="/a.png" srcset="/a.png 1x"/>','',''],
  ]) {
    const figure=body=>'<figure class="wp-block-image'+(saved?' size-large':'')+'">'+body+'</figure>';
    const raw=first+'\n\n'+wrap('image',figure(image),attrs)+'\n\n'+second;
    const op=alterImage(raw,replacement,'Une photo "neuve"');
    const img=wordPressBlockMap(raw).media[0];
    assert.ok(canReplaceSource(raw,img));
    const updated=change(raw,op);
    assert.equal(updated,first+'\n\n'+wrap('image',figure('<img src="/nouvelle.png?taille=large&amp;theme=bois" alt="Une photo &quot;neuve&quot;"/>'),saved)+'\n\n'+second);
    assert.deepEqual(validate(updated,raw,op,true),{content:raw});
    assert.equal(change(raw,alterImage(raw,img.src,'Description')).includes(attrs),true);
    deny(raw,alterImage(raw,'data:image/svg+xml,test','Image'));
  }
});

test('attached WordPress images and responsive sources with extra settings only allow text edits',()=>{
  for(const raw of ['<img class="wp-image-41" src="/a.png">','<img data-attachment-id="41" src="/a.png">',
    '<img src="/a.png" srcset="/a.png 1x, /b.png 2x">','<img data-src="/a.png" src="/a.png">',
    wrap('image','<figure class="wp-block-image"><img src="/a.png"/><figcaption>Légende</figcaption></figure>',' {"id":41}'),
    wrap('image','<figure class="wp-block-image"><a href="/blog"><img src="/a.png"/></a></figure>',' {"id":41}'),
    wrap('image','<figure class="wp-block-image"><img src="/a.png" width="100"/></figure>',' {"id":41}'),
    wrap('image','<figure class="wp-block-image"><img src="/a.png"/></figure>',' {"id":41,"className":"extra"}'),
    wrap('image','<figure class="wp-block-image custom"><img src="/a.png"/></figure>',' {"id":41}'),
    wrap('image','<figure class="wp-block-image"><img src="/a.png"/></figure><p>Texte à garder</p>',' {"id":41}')]) {
    const img=wordPressBlockMap(raw).media[0];
    assert.ok(img);
    assert.equal(canReplaceSource(raw,img),false,raw);
    deny(raw,alterImage(raw,'/nouvelle.png','Autre photo'));
    assert.equal(change(raw,alterImage(raw,'/a.png','Notre photo')),raw.replace('<img','<img alt="Notre photo"'));
  }
});

test('removal cannot erase the last editable part or drop Gutenberg mode, including on mixed pages',()=>{
  const image='<img src="/a.png">', text='<p>Texte</p>';
  const imageOnly=wrap('html',image+'<div></div>');
  const textOnly=wrap('html',text+'<div></div>');
  for(const [raw,part,ranges] of [[imageOnly,image,[]],[textOnly,text,[{start:textOnly.indexOf('Texte'),end:textOnly.indexOf('Texte')+5}]]]) {
    const op={kind:'remove',start:raw.indexOf(part)};
    const index=wordPressBlockMap(raw,ranges);
    assert.throws(()=>changeBlock(raw,index,true,op),/WP_CONTENT_MARKUP_CHANGE_REFUSED/u);
    const doc=page(raw);
    doc.content.editableRanges=ranges;
    assert.throws(()=>validateWordPressContentPatch(doc,{content:raw.replace(part,'')},undefined,{operation:op,reverse:false}),
      {code:'WP_CONTENT_MARKUP_CHANGE_REFUSED'});
  }
  const mixed=wrap('html',text+image);
  const doc=page(mixed);
  doc.content.editableRanges=[{start:mixed.indexOf('Texte'),end:mixed.indexOf('Texte')+5}];
  const remove={kind:'remove',start:mixed.indexOf(text)};
  const remaining=mixed.replace(text,'');
  assert.deepEqual(validateWordPressContentPatch(doc,{content:remaining},undefined,{operation:remove,reverse:false}),{content:remaining});
  deny(first+'\n<p>Texte classique</p>',{kind:'remove',start:0});
});

test('the operation contract rejects extra properties, malformed offsets, arrays and shortcode input',()=>{
  for (const operation of [null,{},[],[move],{...move,extra:1},{...move,start:2.5},{...move,start:'0'},{...move,start:-1},
    {...move,start:262145},{kind:'append',start:0},add('script','test'),add('paragraph','test','/extra'),
    add('paragraph','[gallery]'),add('paragraph',''),add('heading','abc\u0000def'),add('button','test','javascript:void(0)'),
    add('image','test','//domain.example/img.png'),add('paragraph','x'.repeat(4001))]) {
    assert.equal(isBlockOperation(operation),false,JSON.stringify(operation));
    deny(original,operation);
  }
});
