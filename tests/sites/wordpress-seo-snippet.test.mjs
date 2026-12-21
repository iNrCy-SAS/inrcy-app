import test from 'node:test';
import assert from 'node:assert/strict';
import { modules } from './page-selection.fixture.mjs';

const load = modules();
const { suggestWordPressDescription: suggest } = load('app/dashboard/sites/wordPressSeoSnippet.ts');
const { sanitizeWordPressPreview } = load('lib/sites/wordpressPreviewDocument.ts');
const { auditWordPressSeo } = load('lib/sites/wordpressSeo.ts');
const field = value => ({raw: value, rendered: value});
const page = {
  id: 12, kind: 'pages', status: 'publish', siteUrl: 'https://atelier.example', url: 'https://atelier.example/mentions/',
  revision: 'a'.repeat(64), editor: {kind: 'elementor'}, editableFields: [],
  title: field('Titre confidentiel'), excerpt: field('Adresse privée de la direction'), content: field('Brouillon privé'),
  metadata: {seo: {source: 'rank-math-meta', title: null, description: 'Réglage privé', canonicalUrl: null, robotsIndex: null}},
};
const short = 'Consultez les mentions légales de notre entreprise à Saint-Saulve';
const legal = ['Éditeur du site', 'Hébergement', 'Propriété intellectuelle'];
function inspect({language='fr-FR', title='Mentions légales', headings=legal, description=short, duplicate=false}={}) {
  const head = description ? '<meta name="description" content="' + description + '">' : '';
  const html = '<html lang="' + language + '"><head><title>' + title + '</title>' + head.repeat(duplicate ? 2 : 1)
    + '</head><body><main><h1>' + title + '</h1>' + headings.map(text=>'<h2>'+text+'</h2>').join('') + '</main></body></html>';
  return auditWordPressSeo(page, sanitizeWordPressPreview(html,page.url).metadata);
}

test('a protected 65-character Elementor description gets a free, editable suggestion based on the public legal sections', () => {
  const audit = inspect();
  assert.equal(audit.metrics.description.length, 65);
  const original = JSON.stringify([audit,page]);
  const text = suggest(audit,page,'en-US');
  assert.ok(text.startsWith(short + '. '));
  assert.match(text,/éditeur du site, l’hébergement et la propriété intellectuelle\.$/u);
  assert.ok([...text].length >= 70 && [...text].length <= 160);
  assert.equal(JSON.stringify([audit,page]),original);
  assert.equal(inspect({description:text}).findings.find(f=>f.code==='SEO_DESCRIPTION').status,'pass');
  const missing = suggest(inspect({description:''}),page,'fr');
  assert.match(missing,/^Les mentions légales présentent l’éditeur/u);
  assert.doesNotMatch(missing,/privé|confidentiel/u);
});

test('stale, unavailable, duplicate or unconfirmed tags and other SEO checks are never rewritten', () => {
  const audit = inspect();
  for (const candidate of [
    inspect({duplicate:true}), inspect({description:'a'.repeat(165)}),
    {...audit,contentRevision:'b'.repeat(64)}, {...audit,publicPage:undefined},
    {...audit,publicPage:{...audit.publicPage,status:503}}, {...audit,publicPage:{...audit.publicPage,url:page.siteUrl}},
    {...audit,findings:[{code:'SEO_DESCRIPTION_ALIGNMENT',status:'warning'}]},
    {...audit,findings:[{code:'SEO_DESCRIPTION',status:'unknown'}]},
    {...audit,metrics:{...audit.metrics,description:{...audit.metrics.description,confirmed:false}}},
  ]) assert.equal(suggest(candidate,page,'fr'),null);
  for (const candidate of [{...page,status:'private'},{...page,status:'draft'},{...page,redacted:true}]) {
    assert.equal(suggest(audit,candidate,'fr'),null);
  }
});

test('the public language wins over the dashboard, complete section names appear once and no raw HTML or contacts leak', () => {
  const audit = inspect({language:'en-GB',title:'Handmade furniture',description:'Browse the furniture in our workshop.',
    headings:['[private]', 'staff@example.org', 'Call 01 22 33 44 55', '&lt;script&gt;', 'Outdoor tables and chairs', 'Outdoor tables and chairs', 'Wood finishes']});
  const text = suggest(audit,page,'fr');
  assert.equal(text,'Browse the furniture in our workshop. Read the sections “Outdoor tables and chairs” and “Wood finishes”.');
  assert.equal(suggest(inspect({language:'ja-JP'}),page,'fr'),null);
  assert.equal(suggest(inspect({description:'',headings:['Contact 0601020304','staff@atelier.example','[contact]']}),page,'fr'),null);
});

test('a long public description can contribute a complete opening sentence without cutting text or inventing a missing ending', () => {
  const opening = 'Notre atelier répare les meubles en bois et restaure les sièges anciens à Saint-Saulve.';
  const audit = inspect({title:'Atelier',headings:[],description:opening+' '+opening});
  assert.equal(suggest(audit,page,'fr'),opening);
  assert.equal(suggest(inspect({title:'Atelier',headings:[],description:'Très long texte sans fin '.repeat(11)}),page,'fr'),null);
});

test('all supported page languages can use the observed section names without a language switch', () => {
  for (const [language,title,first,second,expected] of [
    ['fr','Meubles en bois','Tables et chaises de jardin','Finitions pour le bois','Sur la page'],
    ['en','Wooden furniture','Outdoor tables and chairs','Wood finishes','On the'],
    ['de','Holzmöbel','Tische und Stühle für den Garten','Holzoberflächen','Lesen Sie'],
    ['es','Muebles de madera','Mesas y sillas de jardín','Acabados para madera','En la página'],
    ['it','Mobili in legno','Tavoli e sedie da giardino','Finiture per il legno','Nella pagina'],
    ['nl','Houten meubels','Tafels en stoelen voor de tuin','Houtafwerking','Lees op'],
    ['pt','Móveis de madeira','Mesas e cadeiras de jardim','Acabamentos para madeira','Na página'],
    ['tr','Ahşap mobilyalar','Bahçe masaları ve sandalyeleri','Ahşap kaplamalar','sayfasındaki'],
    ['zh','手工木制家具的选购和日常保养指南','如何根据花园的空间和家人的使用习惯挑选木制桌椅','户外木制家具表面处理方法和不同木材的保养技巧','请阅读'],
    ['th','เฟอร์นิเจอร์ไม้','โต๊ะและเก้าอี้สำหรับสวนและระเบียง','การดูแลผิวไม้และการเลือกสี','อ่านหัวข้อ'],
  ]) {
    const text = suggest(inspect({language,title,headings:[first,second],description:''}),page,'en-US');
    assert.ok(text && text.includes(expected) && text.includes(first) && text.includes(second),language);
    assert.ok([...text].length >= 70 && [...text].length <= 160);
  }
});
