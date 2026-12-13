import assert from 'node:assert/strict';
import test from 'node:test';
import {modules, require} from './static-renderer.fixture.mjs';

const {detailView, offerComparison, visualChapterIndex, facingChapters} = modules()('lib/sites/siteEditorialSpreads.ts');
const {parse} = require('next/dist/compiled/node-html-parser');
const source = {type:'services', items:['Une pièce — relever les dimensions','Un ensemble : préparer les plans']};

test('zoom controls name the picture context in addition to the visible action', () => {
  const titles = ['La matière','La lumière'];
  const names = titles.map((title,i)=>parse(detailView('<figure></figure>','fr','photo-'+i,title)).querySelector('input').getAttribute('aria-label'));
  assert.deepEqual(names,['Voir le détail — La matière','Voir le détail — La lumière']);
});

test('a shared service page compares named offers only when all entries have a description', () => {
  const prose = text => '<p>' + text + '</p>';
  const result = parse(offerComparison(source,prose));
  assert.deepEqual(result.querySelectorAll('h3').map(term=>term.text),['Une pièce','Un ensemble']);
  assert.deepEqual(result.querySelectorAll('p').map(term=>term.text),['relever les dimensions','préparer les plans']);
  assert.equal(parse(offerComparison(source,prose,'h2')).querySelectorAll('h2').length,2);
  assert.equal(offerComparison({...source,items:[...source.items,'À confirmer']},prose),'');
  assert.equal(offerComparison({...source,presentation:{layout:'diptych'}},prose),'');
});

test('a visual index links unique pictures to their original chapters and respects an empty media selection', () => {
  const section = {title:'Matière & lumière',type:'story',items:[]};
  const picture = {url:'/photo.webp',width:800,height:550};
  const chapters = [[],[picture],[picture],[{...picture,url:'/geste.webp'}]].map((images,index)=>({section,index,images}));
  const nav = parse(visualChapterIndex('services',chapters,'fr'));
  assert.deepEqual(nav.querySelectorAll('a').map(a=>a.getAttribute('href')),['#inrcy-section-services-2','#inrcy-section-services-4']);
  assert.equal(nav.querySelector('a').text.includes('Matière & lumière'),true);
  assert.equal(visualChapterIndex('services',chapters.slice(0,3),'fr'),'');
  assert.equal(visualChapterIndex('contact',chapters,'fr'),'');
  assert.equal(facingChapters('services',chapters),1);
  chapters[2].section = {...section,presentation:{layout:'carousel'}};
  assert.equal(facingChapters('services',chapters),-1);
});
