import test from 'node:test';
import assert from 'node:assert/strict';
import { modules } from './page-selection.fixture.mjs';

// Same section structure as siteStaticRendererV1, stored in Custom HTML.
const section = '<section class="inrcy-project-section" data-section="hero"><h2>Une idée, plusieurs façons d’être visible</h2>'
  + '<p>  Pour les artisans &amp; commerçants, <strong>iNrCy</strong> simplifie la communication.  </p>'
  + '<ul><li>Création des contenus</li><li>Programmation</li></ul>'
  + '<a class="inrcy-site-cta" href="/contact/" data-site-page="contact">Parler de votre communication<span aria-hidden="true">↗</span></a></section>';
const custom = '<!-- wp:group {"layout":{"type":"constrained"}} -->\n<div class="wp-block-group">\n<!-- wp:html -->\r\n'
  + '<main><div class="inrcy-site-sections">' + section + '</div></main>\r\n<!-- /wp:html -->\n</div>\n<!-- /wp:group -->';
const active = '<!-- wp:html --><style>.inrcy-site-cta::after{content:"↗"}</style><svg><title>Décor</title></svg>'
  + '<script>const text = "<p>A ignorer</p>";</script><form><p>Formulaire</p><button>Valider</button></form>'
  + '<button type="button">Découvrir</button><!-- /wp:html -->';
const target = {id: 15, kind: 'pages'};
const field = raw => ({raw, rendered: raw.replace(/<!--[\s\S]*?-->/gu,'')});
function fixture(raw) {
  const stored = {id: target.id, type:'page', status:'publish', slug:'accueil', title:field('Accueil'), excerpt:field(''), content:field(raw)};
  const writes = [];
  const session = {
    siteUrl:'https://example.test/', capabilities:{editPages:true, publishPages:true, unfilteredHtml:false},
    containsSecret:()=>false, redact:text=>text,
    async get(path,params) {
      assert.equal(path,'wp/v2/pages/15');
      assert.equal(params.context,'edit');
      return {status:200,data:structuredClone(stored)};
    },
    async post(path,patch) {
      assert.equal(path,'wp/v2/pages/15');
      assert.deepEqual(Object.keys(patch),['content']);
      writes.push(patch.content);
      stored.content = field(patch.content);
      return {status:200,data:{id:target.id}};
    },
  };
  const load = modules({'@/lib/sites/wordpress':{withWordPressRestSession:(_credentials,_options,fn)=>fn(session)}});
  const api = load('lib/sites/wordpressContent.ts');
  return {stored,session,writes,api,load,
    read:()=>api.readWordPressContent({},target),
    write:(before,content,options={},confirm=true)=>api.updateWordPressContent({},{
      ...target,expectedRevision:before.revision,allowPublishedUpdate:confirm,patch:{content}
    },options),
  };
}
const texts = doc => doc.content.editableRanges.map(({start,end,tag})=>[tag,doc.content.raw.slice(start,end)]);

test('a Gutenberg Custom HTML section exposes the source text of heading, paragraph, list and CTA, not Gutenberg comments or generated icons',async()=>{
  const f=fixture(custom), page=await f.read();
  assert.equal(page.editor.kind,'gutenberg');
  assert.ok(page.editableFields.includes('content'));
  assert.deepEqual(texts(page),[
    ['H2','Une idée, plusieurs façons d’être visible'],['P','Pour les artisans &amp; commerçants,'],['STRONG','iNrCy'],
    ['P','simplifie la communication.'],['LI','Création des contenus'],['LI','Programmation'],['A','Parler de votre communication'],
  ]);
  assert.deepEqual(f.load('lib/sites/wordpressImprovementCapabilities.ts').wordPressImprovementFields(page),['title','excerpt']);
  const revised=custom.replace('Une idée, plusieurs façons d’être visible','Plus de visibilité 🔎')
    .replace('artisans &amp; commerçants','TPE &amp; PME').replace('Programmation','Diffusion').replace('Parler de votre communication','Nous contacter');
  const saved=await f.write(page,revised);
  assert.equal(saved.verified,true);
  assert.equal(saved.document.content.raw,revised);
  assert.notEqual(saved.document.revision,page.revision);
  assert.equal((await f.write(saved.document,custom)).document.content.raw,custom);
  assert.deepEqual(f.writes,[revised,custom]);
});

test('mixed pages require appropriate capabilities and do not expose scripts, locked blocks, SVG, forms, shortcodes, hidden text or templates',async()=>{
  const frozen='<!-- wp:shortcode -->[contact-form-7 title="Test"]<!-- /wp:shortcode -->'
    +'<div hidden><p>Hidden</p></div><template><p>Template</p></template>[promo]<p>Ad</p>[/promo]'
    +'<!-- wp:query {"queryId":1} --><p>Loop</p><!-- /wp:query -->'
    +'<!-- wp:paragraph {"lock":{"remove":true}} --><p>Locked</p><!-- /wp:paragraph -->'
    +'<!-- wp:paragraph {"metadata":{"bindings":{"content":{"source":"test"}}}} --><p>Bound</p><!-- /wp:paragraph -->';
  const before=custom+active+frozen, f=fixture(before);
  assert.equal((await f.read()).editableFields.includes('content'),false);
  f.session.capabilities.unfilteredHtml=true;
  const page=await f.read();
  assert.deepEqual(texts(page).slice(7),[['BUTTON','Découvrir']]);
  const next=before.replace('Découvrir','Voir les offres');
  await f.write(page,next);
  assert.deepEqual(f.writes,[next]);
  for (const [needle,replacement] of [
    ['Formulaire','Formulaire 2'],['Décor','Logo'],['A ignorer','New script'],['::after','::before'],['Hidden','Shown'],
    ['promo','banner'],['Ad','New Ad'],['Template','Fragment'],['Loop','Other'],['Locked','Updated'],['Bound','Unbound'],
    ['href="/contact/"','href="/contact-2/"'],['<h2>', '<h3>'],['"constrained"','"flex"'],['↗','↕'],['</main>','</main> '],
    ['Programmation','<strong>Après</strong>'],['Programmation','[gallery]'],['Programmation','&#91;gallery&#93;'],
    ['Programmation','https://example.test/'],['Programmation',''],['Programmation','<!-- wp:separator /-->']
  ]) {
    const changed=before.replace(needle,replacement);
    assert.notEqual(before,changed);
    assert.throws(()=>f.api.validateWordPressContentPatch(page,{content:changed}),{code:'WP_CONTENT_MARKUP_CHANGE_REFUSED'},needle);
  }
});

test('fresh WordPress permissions, publication approval and preflight revision are mandatory for a mixed edit',async()=>{
  const f=fixture(custom), before=await f.read(), after=custom.replace('Programmation','Planification');
  await assert.rejects(f.write(before,after,{},false),{code:'WP_CONTENT_PUBLICATION_CONFIRMATION_REQUIRED'});
  await assert.rejects(f.write(before,after,{beforeWrite:()=>{throw new Error('Access revoked');}}),{code:'WP_CONTENT_WRITE_GUARD_REJECTED'});
  for(const key of ['editPages','publishPages']){
    f.session.capabilities[key]=false;
    await assert.rejects(f.write(before,after),{code:'WP_CONTENT_FIELD_UNAVAILABLE'});
    f.session.capabilities[key]=true;
  }
  f.stored.content=field(custom.replace('iNrCy','iNrCy Pro'));
  await assert.rejects(f.write(before,after),{code:'WP_CONTENT_REVISION_CONFLICT'});
  assert.deepEqual(f.writes,[]);
});

test('manual editing works above the AI limit but never replaces truncated, redacted, unbalanced or solely dynamic content',async()=>{
  const source='<!-- wp:html --><div class="hero">'+'é'.repeat(65000)+'</div><!-- /wp:html -->'+custom;
  const f=fixture(source), before=await f.read();
  assert.equal(before.content.rawTruncated,false);
  await f.write(before,source.replace('Programmation','Planification'));
  for(const raw of [source.repeat(3),custom.replace('<!-- /wp:html -->',''),'<!-- wp:shortcode -->[news]<!-- /wp:shortcode -->']){
    const page=await fixture(raw).read();
    assert.equal(page.editableFields.includes('content'),false);
  }
  f.session.containsSecret=()=>true;
  assert.equal((await f.read()).editableFields.includes('content'),false);
});

test('a standalone locked or dynamically bound block cannot be altered through a neighbouring native paragraph',async()=>{
  const plain='<!-- wp:paragraph --><p>Modifiable</p><!-- /wp:paragraph -->';
  for (const body of [
    '<!-- wp:group {"templateLock":"all"} --><div><p>Protégé</p></div><!-- /wp:group -->',
    '<!-- wp:heading {"lock":{"move":true}} --><h2>Protégé</h2><!-- /wp:heading -->',
    '<!-- wp:paragraph {"metadata":{"bindings":{"content":{"source":"test"}}}} --><p>Protégé</p><!-- /wp:paragraph -->',
    '<!-- wp:vendor/widget --><div>Protégé</div><!-- /wp:vendor/widget -->',
  ]) {
    const raw=plain+body, f=fixture(raw), page=await f.read();
    assert.deepEqual(texts(page),[['P','Modifiable']]);
    await assert.rejects(f.write(page,raw.replace('Protégé','Autre')),{code:'WP_CONTENT_MARKUP_CHANGE_REFUSED'});
    assert.equal((await f.write(page,raw.replace('Modifiable','Corrigé'))).verified,true);
  }
});

test('an image-only Custom HTML body exposes image operations but never allows a raw patch',async()=>{
  const raw='<!-- wp:html --><figure><img src="/atelier.jpg" alt="Avant"></figure><!-- /wp:html -->';
  const f=fixture(raw), doc=await f.read();
  assert.ok(doc.editableFields.includes('content'));
  assert.equal(doc.content.blockMap.media.length,1);
  assert.deepEqual(doc.content.editableRanges,[]);
  await assert.rejects(f.write(doc,raw.replace('Avant','Après')),{code:'WP_CONTENT_MARKUP_CHANGE_REFUSED'});
  const operation={kind:'image',start:raw.indexOf('<img'),url:'/atelier.jpg',text:'Après'};
  const saved=await f.write(doc,raw.replace('Avant','Après'),{blockProof:{operation,reverse:false}});
  assert.equal(saved.verified,true);
  assert.equal((await f.write(saved.document,raw,{blockProof:{operation,reverse:true}})).verified,true);
});
