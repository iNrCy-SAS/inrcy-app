import test from 'node:test';
import assert from 'node:assert/strict';
import {modules,require} from './static-renderer.fixture.mjs';
import {compositionProject} from './composition-renderer.fixture.mjs';

const load=modules(),{parse}=require('next/dist/compiled/node-html-parser');
const {siteEditionPalette,readableSiteInk}=load('lib/sites/siteEditionPalette.ts');
const {sitePrintPalette}=load('lib/sites/sitePrintPalette.ts');
const {renderStaticSiteBody}=load('lib/sites/siteStaticRenderer.ts');
const {SITE_DESIGN_SYSTEMS}=load('lib/sites/siteDesignSystems.ts');
const {siteCreationProgram}=load('lib/sites/siteCreationPrograms.ts');

function contrast(a,b) {
  const luminance=hex=>{
    const [r,g,b]=hex.slice(1).match(/../gu).map(c=>parseInt(c,16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
    return .2126*r+.7152*g+.0722*b;
  };
  const values=[luminance(a),luminance(b)].sort((x,y)=>x-y);
  return (values[1]+.05)/(values[0]+.05);
}

test('editorial papers, reversed text and the brand accent have accessible ink for light, dark and near-threshold palettes',()=>{
  const palettes=[
    {background:'#FFFFFF',surface:'#F4F0EC',text:'#262722',accent:'#943F24'},
    {background:'#FFFFFF',surface:'#FFF3EB',text:'#1C1424',accent:'#FF7025'},
    {background:'#131520',surface:'#232226',text:'#F2EDE3',accent:'#BEFB50'},
    {background:'#757575',surface:'#D3D3D3',text:'#767676',accent:'#777777'},
  ];
  for(const p of palettes)for(const style of ['luxe','dynamique','authentique']){
    const roles=siteEditionPalette(p,style);
    assert.equal(roles.marks[0],p.accent);
    for (const [bg,ink] of [[roles.band,roles.bandText],[roles.bandTexture,roles.bandText],[roles.ink,roles.reversed],[p.accent,readableSiteInk(p.accent,p.text)],[roles.wash,readableSiteInk(roles.wash,p.text)]])assert.ok(contrast(bg,ink)>=4.5,[style,bg,ink]);
  }
});

test('nine print palettes adapt to the brand, keep neutral accents neutral and pair every paper with readable ink',()=>{
  const warm={background:'#fffaf3',surface:'#fffcf5',text:'#23212a',accent:'#943f24'};
  const cool={...warm,accent:'#216e91'};
  const neutral={background:'#282828',surface:'#343434',text:'#e6e6e6',accent:'#929292'};
  const midtone={background:'#838383',surface:'#ababab',text:'#767676',accent:'#787a75'};
  const solids=new Set();
  for(const system of SITE_DESIGN_SYSTEMS){
    const prints=[warm,cool,neutral,midtone].map(palette=>sitePrintPalette(palette,system));
    solids.add(prints[0].solid);
    assert.notEqual(prints[0].solid,prints[1].solid,system.id);
    for(const stock of prints)for(const role of ['paper','solid','light','dark','pop']){
      assert.ok(contrast(stock[role],stock[role+'Ink'])>=4.5,[system.id,role,stock[role],stock[role+'Ink']]);
    }
    for(const role of ['paper','solid','light','pop']){
      const neutralInk=prints[2][role].slice(1).match(/../gu).map(c=>parseInt(c,16));
      assert.ok(Math.max(...neutralInk)-Math.min(...neutralInk)<=2,[system.id,role,neutralInk]);
    }
  }
  assert.equal(solids.size,9);
});

test('a single blue ink never introduces a second hue, and the same print follows a new paper stock',()=>{
  const blue={background:'#ffffff',surface:'#e6e6e6',text:'#222222',accent:'#2626cc'};
  for(const system of SITE_DESIGN_SYSTEMS){
    const print=sitePrintPalette(blue,system);
    for(const role of ['solid','light','dark','pop','paper']){
      const [r,g,b]=print[role].slice(1).match(/../gu).map(c=>parseInt(c,16));
      assert.equal(r,g,system.id+' '+role);
      assert.ok(b>=g,system.id+' '+role);
    }
    const next=sitePrintPalette({...blue,surface:'#cbcbe8'},system);
    assert.notEqual(print.paper,next.paper);
    assert.notEqual(print.light,next.light);
    if(system.id==='dynamique-6')assert.equal(print.solid,blue.accent);
  }
});

test('each signed programme leaves prose on the page and reserves exact local retouches',()=>{
  for(const system of SITE_DESIGN_SYSTEMS){
    const project=compositionProject('editorial',true),program=siteCreationProgram(system.pages,2);
    project.designSystem=system.id;
    project.designIdentity={luxe:'luxury',dynamique:'dynamic',authentique:'authentic'}[system.style];
    project.creationProgram={version:2,id:program.id};
    project.editorialVolume='long-form-v1';
    project.artDirection.headerBackground='#103647';
    project.sharedRegions={footer:{background:'#502840'}};
    project.pages=program.pages.map(page=>({id:page.id,title:'Page '+page.id,sections:page.blocks.map((block,i)=>({
      type:block.type,title:'Article '+i,body:'Nous étudions le projet avec vous.',items:[],cta:null,
    }))}));
    project.artDirection.sections=program.pages.map(page=>({pageId:page.id,opening:page.opening,layouts:page.blocks.map(b=>b.layout),density:page.blocks.map(b=>b.density),media:page.blocks.map(b=>b.media)}));
    const page=project.pages.find(item=>item.id==='services');
    page.sections[1].presentation={background:'#143950',imageIds:[]};
    const render=()=>parse(renderStaticSiteBody({project,pageId:'services'}));
    const doc=render(),local=doc.querySelector('#inrcy-section-services-2');
    assert.equal(doc.querySelectorAll('[data-edition-surface=band]').length<=1,true);
    assert.ok(doc.querySelector('[data-edition-surface=flow] p'),system.id);
    assert.ok(local.getAttribute('style').includes('#143950'));
    assert.equal(local.hasAttribute('data-edition-surface'),false);
    assert.ok(doc.querySelector('#inrcy-site-header').getAttribute('style').includes('#103647'));
    assert.ok(doc.querySelector('footer').getAttribute('style').includes('#502840'));
    delete project.designSystem;
    assert.equal(render().querySelector('[data-edition-surface]'),null);
  }
});
