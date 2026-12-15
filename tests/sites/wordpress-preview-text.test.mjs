import test from 'node:test';
import assert from 'node:assert/strict';
import {modules,require} from './page-selection.fixture.mjs';

const load=modules();
const {parseFragment}=require('parse5');
const {sanitizeWordPressPreview,elementorReviewPages}=load('lib/sites/wordpressPreviewDocument.ts');
const {editableTextParts,textPatch,previewMatches}=load('app/dashboard/sites/wordPressText.ts');
const {gutenbergTextRanges,gutenbergTextOnlyChange}=load('lib/sites/wordpressGutenbergText.ts');
const origin='https://atelier.example/';
function partsFor(doc) {
  // Only the entity decoder uses a browser API in wordPressText.
  const previous=globalThis.document;
  globalThis.document={createElement(tag){
    assert.equal(tag,'textarea');
    return {set innerHTML(html){
      assert.ok(!html.includes('<'));
      this.value=parseFragment(html).childNodes.map(node=>node.value).join('');
    }};
  }};
  try {return editableTextParts(doc);}
  finally {if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
}
const field=raw=>({raw,rendered:raw,rawTruncated:false});
const page=raw=>({editor:{kind:'gutenberg'},content:field(raw),title:field('Accueil'),excerpt:field(''),editableFields:['title','excerpt','content']});
const render=(html,rawHtml,editableHtml=rawHtml,title='Accueil')=>sanitizeWordPressPreview(html,origin,{rawHtml,editableHtml,title});

test('Gutenberg text runs round-trip through real public headings, inline marks and links without flattening markup',()=>{
  const body='<h2 class="wp-block-heading">L\'atelier &amp; la pose...</h2>\r\n'
    +'<p>Du bois&nbsp;<strong>sur mesure</strong> pour <a class="cta" href="/services?a=b&amp;c=d">votre intérieur</a> à Bordeaux.</p>';
  const raw='<!-- wp:heading -->'+body+'<!-- /wp:heading -->';
  const doc=page(raw);
  doc.excerpt=field('sur mesure');
  const theme=render('<main><h1>Accueil</h1>'+body.replace("L\'atelier","L&#8217;atelier").replace('pose...','pose…')+'</main>',raw,body);
  const parts=partsFor(doc), matches=previewMatches(parts,theme.elements);
  assert.equal(matches.size,7);
  assert.deepEqual(theme.elements.map(({id})=>parts[matches.get(id)].tag),['','H2','P','STRONG','P','A','P']);
  assert.match(theme.html,/<p><span data-inrcy-wp-id="[^"]+">Du bois<\/span>&nbsp;<strong data-inrcy-wp-id=/u);
  assert.match(theme.html,/<a class="cta" data-inrcy-wp-id="[^"]+">votre intérieur<\/a>/u);
  assert.doesNotMatch(theme.html,/<p data-inrcy-wp-id|href=|<script/iu);
  assert.deepEqual(theme.metadata.links,[{href:'https://atelier.example/services?a=b&c=d',text:'votre intérieur'}]);
  const index=text=>matches.get(theme.elements.find(candidate=>candidate.text===text).id);
  const patch=textPatch(doc,parts,{[index('Du bois')]:'Du chêne',[index('sur mesure')]:'robuste & local',[index('votre intérieur')]:'vos <projets>'});
  assert.deepEqual(patch,{content:raw.replace('Du bois','Du chêne').replace('sur mesure','robuste &amp; local').replace('votre intérieur','vos &lt;projets&gt;')});
});

test('iNrCy cards and CTA match only the actual section, even with an intro mirror, a hidden arrow and a repeated excerpt',()=>{
  const cta='<a href="/contact/" class="inrcy-site-cta">Parler de votre communication<span aria-hidden="true">↗</span></a>';
  const intro='<div class="inrcy-site-intro-copy"><h1>Accueil</h1>'+cta+'</div>';
  const section='<div class="inrcy-site-sections"><section class="inrcy-project-section"><h2>Vos offres</h2>'
    +'<p>Un projet d\'équipe</p><ul><li>Photos</li><li>Vidéos</li></ul>'+cta+'</section></div>';
  for(const copyInRaw of [false,true]) {
    const body=(copyInRaw?intro:'')+section;
    const raw='<!-- wp:html -->\r\n'+body+'\r\n<!-- /wp:html -->';
    const doc=page(raw);
    doc.content.editableRanges=gutenbergTextRanges(raw);
    doc.excerpt=field('Parler de votre communication');
    const theme=render('<main>'+intro+section.replace("d\'équipe",'d&rsquo;équipe')+'</main>',raw,body);
    const parts=partsFor(doc), matches=previewMatches(parts,theme.elements);
    for (const tag of ['H2','P','LI','A']) assert.ok([...matches.values()].some(index=>parts[index].tag===tag));
    const labels=theme.elements.filter(el=>el.text.startsWith('Parler'));
    assert.equal(labels.length,1);
    const index=matches.get(labels[0].id);
    assert.equal(parts[index].start,raw.lastIndexOf('Parler'));
    assert.match(theme.html,/<a class="inrcy-site-cta"><span data-inrcy-wp-id="[^"]+" style="display:inline!important">Parler de votre communication<\/span><span aria-hidden="true">↗<\/span>/u);
    const patch=textPatch(doc,parts,{[index]:'Parlons de votre projet'});
    assert.equal(patch.content,raw.replace(section,section.replace('Parler de votre communication','Parlons de votre projet')));
    assert.equal(gutenbergTextOnlyChange(raw,patch.content),true);
    const stale=previewMatches(parts,[{...labels[0],sourceStart:labels[0].sourceStart+1}]);
    assert.equal(stale.size,0);
  }
});

test('a known theme decoration is kept outside the editable label and ordinary links never lose a suffix',()=>{
  const html='<section class="inrcy-project-section"><a class="inrcy-site-cta">Nos réalisations ↗</a></section><a>Contact ↗</a>';
  const theme=render(html,'<a>Nos réalisations</a><a>Contact</a>');
  assert.deepEqual(theme.elements.map(el=>el.text),['Nos réalisations']);
  assert.match(theme.html,/Nos réalisations<\/span> ↗<\/a>/u);
});

test('a separator inside inline emphasis remains outside the edited node on both sides',()=>{
  const raw='<p>Une<strong> offre&nbsp;</strong>sur mesure</p>';
  const theme=render(raw,raw);
  assert.match(theme.html,/<strong> <span data-inrcy-wp-id="[^"]+">offre<\/span>&nbsp;<\/strong>/u);
  const doc=page(raw), parts=partsFor(doc), id=theme.elements.find(el=>el.text==='offre').id;
  const index=previewMatches(parts,theme.elements).get(id);
  assert.equal(textPatch(doc,parts,{[index]:'prestation'}).content,raw.replace('offre','prestation'));
});

test('ambiguous sources, duplicate public nodes, accent or case changes, partial matches and repeated IDs are refused',()=>{
  const raw='<p>Équipe</p>';
  const doc=page(raw+raw);
  assert.equal(render(raw+raw,raw).elements.length,0);
  assert.equal(render(raw,raw+raw).elements.length,0);
  assert.equal(render('<p>Equipe</p><p>équipe</p><p>Notre Équipe</p>',raw).elements.length,0);
  assert.equal(previewMatches(partsFor(doc),render(raw,raw).elements).size,0);
  assert.equal(previewMatches(partsFor(page(raw)),[{id:'x',text:'Équipe'},{id:'x',text:'Accueil'}]).size,0);
  assert.equal(render('<nav><a>Équipe</a></nav><form><p>Équipe</p></form><aside>Équipe</aside>',raw).elements.length,0);
});

test('only server-authorized ranges are offered on mixed pages, even if a template also renders protected fields',()=>{
  const raw='<!-- wp:html --><script>private()</script><p>Texte</p><button onclick="evil()">Découvrir</button><!-- /wp:html -->';
  const doc=page(raw), all=gutenbergTextRanges(raw);
  const theme=render(raw,raw);
  assert.doesNotMatch(theme.html,/onclick|private\(|<button|<script/iu);
  doc.content.editableRanges=[];
  assert.equal(previewMatches(partsFor(doc),theme.elements).size,0);
  doc.content.editableRanges=all.filter(part=>part.tag==='BUTTON');
  const parts=partsFor(doc), matches=previewMatches(parts,theme.elements);
  assert.deepEqual([...matches.values()].map(index=>parts[index].text),['Découvrir']);
  assert.deepEqual(textPatch(doc,parts,{[[...matches.values()][0]]:'En savoir plus'}),{content:raw.replace('Découvrir','En savoir plus')});
});

test('Elementor targeting remains scoped by document and widget and fails closed on duplicate widget instances',()=>{
  const card='<div data-id="hero123"><a>Contact <span aria-hidden="true">↗</span></a></div>';
  const item={key:'hero123:text:0',text:'Contact'};
  const project={elementor:{id:5,items:[item]}};
  const theme=sanitizeWordPressPreview('<main data-elementor-id="5">'+card+'</main><div data-elementor-id="6">'+card+'</div>',origin,project);
  assert.deepEqual(theme.elements.map(el=>el.elementorKey),[item.key]);
  const after=elementorReviewPages(theme,[{...item,text:'Parlons'}]).after;
  assert.match(after,/Parlons<\/span> <span aria-hidden="true">↗/u);
  const duplicate=sanitizeWordPressPreview('<main data-elementor-id="5">'+card+card+'</main>',origin,project);
  assert.equal(duplicate.elements.length,0);
  assert.equal(previewMatches([{elementorKey:item.key,text:item.text}],theme.elements.concat(theme.elements)).size,0);
});
