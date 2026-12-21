import test from 'node:test';
import assert from 'node:assert/strict';
import {modules} from './static-renderer.fixture.mjs';

const {buildWordPressSiteOverview: overview} = modules()('lib/sites/wordpressSiteOverview.ts');
const row = (id, patch = {}) => ({id,kind:'pages',title:'Document '+id,url:'https://atelier.test/page-'+id+'/',score:null,...patch});
const ofKind = (result,kind) => result.findings.filter(f => f.kind === kind);

test('overview averages only valid observations, keeps zero and counts each WP resource once', () => {
  assert.deepEqual(overview([],true),{mean:null,scored:0,findings:[]});
  const rows = [row(1,{score:100}),row(1,{score:0}),row(1,{kind:'posts',score:83,url:'https://atelier.test/article/'}),
    row(3),row(4,{score:Number.NaN}),row(5,{score:101}),row(6,{score:-1})];
  const before = structuredClone(rows);
  const result = overview(rows,false);
  assert.equal(result.mean,42);
  assert.equal(result.scored,2);
  assert.deepEqual(rows,before);
});

test('partial inventories can confirm repeated snippets without concluding that destinations or incoming links are missing', () => {
  const result = overview([
    row(1,{title:'Accueil',seoTitle:'L’ATELIER  du  bois',description:'Chêne et pin locaux.',links:['/page-3/']}),
    row(2,{kind:'posts',title:'Guide',seoTitle:"L’atelier du bois",description:'  Che\u0302ne et pin locaux. ',links:[]}),
    row(3,{title:'Accueil',seoTitle:'Un autre titre SEO',links:['/hors-liste/']}),
    row(4,{title:'Accueil',seoTitle:'Encore différent',description:' ',links:[]}),
  ],false);
  assert.deepEqual(result.findings,[
    {kind:'duplicateTitle',source:'posts:2',target:'pages:1'},
    {kind:'duplicateDescription',source:'posts:2',target:'pages:1'},
  ]);
});

test('city variants are compared on actual ordered copy, not titles or an isolated common sentence', () => {
  const local = town => 'Notre équipe de maçons réalise à '+town+' des extensions de maisons individuelles et des ouvertures dans les murs porteurs. '+
    'Après une visite sur place, nous préparons les plans, les fondations et le calendrier des travaux. '+
    'Une fois le chantier terminé, nos artisans reviennent à '+town+' contrôler les finitions et nettoyer les accès.';
  const result = overview([
    row(1,{title:'Maçon à Saint-Saulve',text:local('Saint-Saulve')}),
    row(2,{title:'Maçon à Lille',text:local('Lille')}),
    row(3,{title:'Maçon à Douai',text:'Pour choisir les briques, comparez leur porosité, la qualité des joints et les différentes teintes proposées par les fabricants. Après une visite sur place, nous préparons les plans, les fondations et le calendrier des travaux.'}),
    row(4,{text:'Contactez notre atelier pour un devis gratuit. '.repeat(60)}),
    row(5,{text:'Contactez notre atelier pour un devis gratuit. '.repeat(65)}),
  ],true);
  assert.deepEqual(result.findings,[{kind:'similar',source:'pages:2',target:'pages:1'}]);
});

test('links include navigation, handle relative URLs, fragments, tracking parameters and plain WP identifiers', () => {
  const pages = [
    row(1,{url:'https://atelier.test/',links:['/nos-travaux/#facades','/nos-travaux','?p=3','?page_id=4']}),
    row(2,{url:'https://atelier.test/nos-travaux/',links:['../%C3%A9quipe/?utm_source=site','https://www.atelier.test/article/']}),
    row(3,{url:'https://atelier.test/article',kind:'posts',links:['#intro','mailto:x@example.test']}),
    row(4,{url:'https://atelier.test/?page_id=4',links:[]}),
    row(5,{url:'https://atelier.test/équipe/',links:[]}),
    row(6,{links:['#only-self','/page-6/','?page_id=6']}),
  ];
  assert.deepEqual(overview(pages,true).findings,[{kind:'unlinked',source:'pages:6'}]);
  assert.deepEqual(overview(pages.slice(0,1),false).findings,[]);
  assert.deepEqual(ofKind(overview([...pages,row(7)],true),'unlinked'),[]);
});

test('a missing internal path is one review item, without archive, asset, external, account or query-string noise', () => {
  const links = ['/ancien-service/?utm_source=secret','/ancien-service#partie','/wp-admin/edit.php','/wp-json/wp/v2/posts',
    '/wp-content/uploads/private.png','/category/news','/blog/2022/09/','/auteur/paul','/page/2','/notices/a.pdf',
    '/?s=search','/commande?token=private','tel:123','mailto:a@test.test','javascript:void(0)','//outside.test/path',
    'https://token@atelier.test/hidden','https://atelier.test.other.test/path','/','http://[bad-url','/test%0Demail'];
  const result = overview([row(1,{links}),row(2,{links})],true);
  assert.deepEqual(ofKind(result,'target'),[{kind:'target',source:'pages:1',label:'/ancien-service'}]);
  assert.doesNotMatch(JSON.stringify(result),/secret|token|private/u);
  assert.equal(ofKind(overview([row(1,{links}),row(2,{url:''})],true),'target').length,0);
});

test('an opportunity needs an actual contextual phrase and a known absence of the link', () => {
  const article = row(9,{kind:'posts',text:'Avant de lancer la rénovation de toiture, faites vérifier la charpente. Nos services sont disponibles à Lille.',links:[]});
  const target = row(1,{title:'Rénovation de toiture'});
  const other = [row(2,{title:'Nos services'}),row(3,{title:'Rénovation de maison'}),row(4,{title:'Électricien à Lille'})];
  const result = overview([article,target,...other],false);
  assert.deepEqual(result.findings,[{kind:'opportunity',source:'posts:9',target:'pages:1'}]);
  for (const links of [undefined,['/page-1/#top'],['?page_id=1'],['https://atelier.test/page-1?utm_campaign=x']]) {
    assert.deepEqual(overview([{...article,links},target,...other],false).findings,[]);
  }
});

test('large clusters retain a bounded set of distinct actionable examples and all available scores', () => {
  const text = 'Le menuisier mesure votre ouverture puis conçoit les fenêtres et prépare les huisseries sur mesure avant de poser les joints et de vérifier minutieusement les finitions.';
  const result = overview(Array.from({length:350},(_,i) => row(i+1,{score:75,seoTitle:'Même titre',description:'Même description',text,links:['/ancien/']})),true);
  assert.equal(result.mean,75);
  assert.equal(result.scored,350);
  assert.equal(ofKind(result,'target').length,1);
  for (const kind of ['similar','duplicateTitle','duplicateDescription','unlinked']) {
    const matches = ofKind(result,kind);
    assert.equal(matches.length,8);
    assert.equal(new Set(matches.map(f => f.source)).size,matches.length);
  }
});
