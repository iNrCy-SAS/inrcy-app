import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {compositionProject} from './composition-renderer.fixture.mjs';
import {ACCOUNT,input,modules,require} from './static-renderer.fixture.mjs';

const load=modules();
const {siteCreationProgram}=load('lib/sites/siteCreationPrograms.ts');
const {buildStaticSiteBundle:build}=load('lib/sites/siteStaticBundle.ts');
const {resolveStaticSiteComposition:compose}=load('lib/sites/siteStaticPresentation.ts');
const {chromium,webkit}=require('playwright');
const identities={luxury:{typography:'serif-sans',spacing:'airy'},dynamic:{typography:'architectural',spacing:'compact'},authentic:{typography:'modern-sans',spacing:'balanced'}};
const sectionTitles={home:'Un point de vue neuf',services:'Le conseil',service2:'La collection',service3:'Les ateliers',area:'Nos lieux',about:'L’équipe',faq:'Vos questions',contact:'Contact'};
test('immersive masthead and colophon use one brand link, a keyboard menu, local colours and two legal disclosures', {timeout:80000},async()=>{
 const base=example(8,3,2);base.designIdentity='dynamic';base.coverStyle='immersive';base.title='Atelier Exemple';base.contact={email:'studio@example.test',phone:'+33 1 23 45 67 89'};
 base.visuals.logo={...base.visuals.gallery[0],width:80,height:80};base.visuals.gallery.shift();
 for(const [engine,width] of [[chromium,1440],[webkit,390],[chromium,320]]){
  const browser=await engine.launch({headless:true});
  try{
   const tab=await browser.newPage({viewport:{width,height:844},reducedMotion:'reduce'});await tab.route(/^https?:\/\//u,r=>r.abort());
   for(const custom of [false,true]){
    const project=structuredClone(base);
    if(custom){project.artDirection.headerBackground='#f3e7d0';project.sharedRegions={footer:{background:'#254863'}};}
    const result=build(input({project})),files=new Map(result.files.map(file=>[file.path,file.content]));assert.ok(Buffer.byteLength(files.get('assets/site.css'))<262144);
    await tab.setContent(files.get('index.html').replace(/<link rel="stylesheet"[^>]+>/u,()=>'<style>'+files.get('assets/site.css')+'</style>'));
    const mast=tab.locator('header[data-shell-immersive]'),end=tab.locator('footer[data-shell-immersive]');
    for(const element of [mast,end]){
     const brand=element.getByRole('link',{name:project.title,exact:true});assert.equal(await brand.count(),1);
     assert.equal(await brand.locator('img').getAttribute('alt'),'');assert.equal(await brand.locator('img').getAttribute('src'),base.visuals.logo.url);
     assert.equal(await element.getByRole('link',{name:'Contact',exact:true}).count(),1);
    }
    assert.equal(await mast.evaluate(el=>getComputedStyle(el).backgroundColor),custom?'rgb(243, 231, 208)':'rgb(16, 16, 24)');
    assert.equal(await end.evaluate(el=>getComputedStyle(el).backgroundColor),custom?'rgb(37, 72, 99)':'rgb(16, 16, 24)');
    assert.equal(await end.locator('a[href^="mailto:"]').count(),1);assert.equal(await end.locator('a[href^="tel:"]').count(),1);
    const wordmark=await end.locator('.inrcy-brand-name').evaluate(el=>[getComputedStyle(el).fontSize,getComputedStyle(el.parentElement).fontSize]);
    assert.equal(wordmark[0],wordmark[1]);assert.ok(parseFloat(wordmark[0])>=20 && parseFloat(wordmark[0])<=32,JSON.stringify({width,wordmark,custom}));
    const logoBox=await end.locator(".inrcy-site-logo").boundingBox();assert.ok(logoBox.width<=46 && logoBox.height<=46);
    assert.equal(await end.locator(".inrcy-site-logo").getAttribute("height"),"46");
    assert.equal(await end.locator('details > summary').count(),2);
    const button=mast.getByRole('link',{name:'Contact',exact:true});const logo=await mast.locator('.inrcy-mast-brand').boundingBox(),contact=await button.boundingBox();
    assert.ok(logo.x+logo.width<=contact.x && contact.x+contact.width<=width);
    if(width<1101){
     const summary=mast.locator('summary');await summary.focus();await tab.keyboard.press('Enter');assert.equal(await mast.locator('details[open] nav a:visible').count(),6);
     const menu=await summary.boundingBox();assert.ok(logo.x+logo.width<=menu.x&&menu.x+menu.width<=contact.x);
     await tab.keyboard.press('Enter');assert.equal(await mast.locator('details[open]').count(),0);
    }else assert.equal(await mast.locator('.inrcy-mast-links a:visible').count(),6);
    const legal=end.locator('#inrcy-privacy summary');await legal.focus();await tab.keyboard.press('Space');assert.ok(await end.locator('#inrcy-privacy').evaluate(el=>el.open));
    await end.locator('a[href="#inrcy-site-header"]').click();assert.equal(await tab.evaluate(()=>document.activeElement?.id),'inrcy-site-header');
    assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
   }
  }finally{await browser.close();}
 }
});
function example(count,photoCount=12,version=1){
  const project=compositionProject('graphic',false),program=siteCreationProgram(count,version);
  project.creationProgram={version,id:program.id};
  project.artDirection.hero=program.hero;
  project.artDirection.rhythm=program.rhythm;
  project.pages=program.pages.map(page=>({id:page.id,title:sectionTitles[page.id],navLabel:sectionTitles[page.id],
    sections:page.blocks.map((block,i)=>({type:block.type,title:block.type==='hero'?'Notre maison':page.id==='faq'?'Comment préparer la visite '+(i+1)+' ?':'Le projet '+(i+1),
      body:'Un accompagnement adapté pour comprendre le lieu, décider et préparer le projet.',
      items:block.type==='services'?['Préciser le besoin','Découvrir les outils','Préparer une visite']:[],
      cta:block.type==='hero'?{label:'Voir les offres',action:'services'}:null}))}));
  project.artDirection.sections=program.pages.map(page=>({pageId:page.id,opening:page.opening,layouts:page.blocks.map(b=>b.layout),
    density:page.blocks.map(b=>b.density),media:page.blocks.map(b=>b.media)}));
  const photos=Array.from({length:photoCount},(_,i)=>{
    const id='90000000-0000-4000-8000-'+String(i+1).padStart(12,'0');
    return {id,url:'https://jksufvtiyoexnouzlpdp.supabase.co/storage/v1/object/public/booster/'+ACCOUNT+'/site-assets/'+id+'.webp',source:'upload',width:1200,height:800,alt:'Photographie '+(i+1)};
  });
  project.visuals={hero:photos[0]??null,gallery:photos.slice(1)};
  return project;
}

test('three Authentique photographic marks respond to hover and keyboard without moving the image', {timeout:60000},async()=>{
 const motion=load('lib/sites/siteAuthentiqueMotion.ts').authentiqueEditionMotion;
 assert.equal(motion('luxe-8'),'');
 const browser=await chromium.launch();
 try {
  const tab=await browser.newPage({viewport:{width:1200,height:840}});
  await tab.route(/^https?:\/\//u,r=>r.abort());
  for(const pages of [4,6,8]){
   const project=example(pages,15,2),id='authentique-'+pages;
   project.designSystem=id;project.designIdentity='authentic';Object.assign(project.artDirection,identities.authentic);
   const files=new Map(build(input({project})).files.map(f=>[f.path,f.content]));
   const effect=motion(id);assert.ok(Buffer.byteLength(effect)<1500);
   const css=files.get('assets/site.css');
   await tab.setContent(files.get('index.html').replace(/<link rel="stylesheet"[^>]+>/u,()=>'<style>'+css+'</style>'),{waitUntil:'domcontentloaded'});
   const figure=tab.locator('.inrcy-system-plates figure').first(),link=tab.locator('.inrcy-system-opening a').first();
   const read=()=>figure.evaluate(el=>{
    const mark=getComputedStyle(el,'::after'),img=el.querySelector('img'),rect=img.getBoundingClientRect();
    return {content:mark.content,pointer:mark.pointerEvents,transform:mark.transform,transition:mark.transitionDuration,box:[rect.width,rect.height,getComputedStyle(img).objectPosition]};
   });
   for(const reduced of [false,true]){
    await tab.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'});
    await tab.evaluate(()=>document.activeElement?.blur());await tab.mouse.move(0,0);
    await tab.waitForTimeout(360);
    const rest=await read();assert.equal(rest.content,'""',id);assert.equal(rest.pointer,'none',id);
    const box=await figure.boundingBox();
    for (const engage of [()=>figure.hover({position:{x:box.width*.76,y:box.height*.16}}),()=>link.focus()]){
     await engage();await tab.waitForTimeout(380);
     const active=await read();assert.deepEqual(active.box,rest.box,id+' no image crop change');
     if(reduced){assert.equal(active.transform,rest.transform,id);assert.equal(active.transition,'0s',id);}
     else assert.notEqual(active.transform,rest.transform,id+' mark moves');
     await tab.mouse.move(0,0);await tab.evaluate(()=>document.activeElement?.blur());await tab.waitForTimeout(380);
    }
   }
  }
 }finally{await browser.close();}
});

test('immersive covers use the selected source and local surface, keep a first-screen CTA and respect an explicit hero layout', {timeout:90000},async()=>{
 const parse=load('lib/sites/generatedProject.ts').parseGeneratedSite;
 const p=example(8,7,2);p.designIdentity='dynamic';Object.assign(p.artDirection,identities.dynamic);
 const original=build(input({project:p})), hash=original.manifestHash;
 assert.ok(!original.files.find(file=>file.path==='index.html').content.includes('inrcy-cover-copy'));
 const cover=parse({...p,coverStyle:'immersive'});assert.equal(cover.coverStyle,'immersive');
 for(const identity of ['luxury','authentic'])assert.equal(parse({...p,designIdentity:identity,coverStyle:'immersive'}),null);
 assert.equal(parse({...p,coverStyle:'unknown'}),null);
 assert.equal(parse({...example(8,7,1),designIdentity:'dynamic',coverStyle:'immersive'}),null);
 assert.equal(build(input({project:p})).manifestHash,hash);
 for(const [engine,width] of [[chromium,1440],[webkit,390]]){
  const browser=await engine.launch({headless:true});
  try{
   const tab=await browser.newPage({viewport:{width,height:844},reducedMotion:'reduce'});await tab.route(/^https?:\/\//u,route=>route.abort());
   for(const count of [4,6,8]){
    const project=example(count,7,2);project.coverStyle='immersive';project.designIdentity='dynamic';Object.assign(project.artDirection,identities.dynamic);
    const chosen=project.visuals.gallery.at(-1),hero=project.pages[0].sections.find(s=>s.type==='hero');
    hero.presentation={imageIds:[chosen.id],background:'#ffeedd'};hero.cta=null;
    const bundle=build(input({project})),files=new Map(bundle.files.map(f=>[f.path,f.content]));
    assert.ok(Buffer.byteLength(files.get('assets/site.css'))<262144);
    await tab.setContent(files.get('index.html').replace(/<link rel="stylesheet"[^>]+>/u,'<style>'+files.get('assets/site.css')+'</style>'));
    const intro=tab.locator('.inrcy-cover'),picture=intro.locator('figure img'),cta=intro.locator('a[data-site-page="services"]');
    assert.equal(await picture.getAttribute('src'),chosen.url);assert.equal(await picture.getAttribute('alt'),chosen.alt);
    assert.equal(await intro.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 238, 221)');
    assert.equal(await intro.evaluate(el=>getComputedStyle(el).color),'rgb(42, 41, 38)');
    const button=await cta.boundingBox(),image=await picture.boundingBox();
    assert.ok(button.y>=0&&button.y+button.height<=844&&image.y<844);assert.ok(width===390?image.y>=button.y+button.height:image.x>button.x+button.width);
    await cta.focus();assert.ok(await cta.evaluate(el=>el===document.activeElement&&getComputedStyle(el).outlineStyle!=='none'&&getComputedStyle(el).transitionDuration==='0s'));
    assert.ok(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    hero.presentation.heroLayout='split';
    const manual=build(input({project})).files.find(f=>f.path==='index.html').content;
    assert.ok(!manual.includes('inrcy-cover-copy'));assert.match(manual,/data-hero-layout="split"/u);
   }
  }finally{await browser.close();}
 }
});

test('current headers and footers lay out each identity and keep navigation, contacts and long offer words usable', {timeout:140000},async()=>{
 assert.equal(createHash('sha256').update(load('lib/sites/siteDesignIdentityStyles.ts').SITE_DESIGN_IDENTITY_CSS).digest('hex'),
  '5abf19a09686d3325e6bae31e90a901002fc29372d290cf8908ef48a6f5ec5db');
 for(const [engine,widths] of [[chromium,[320,390,1024,1440]],[webkit,[390,1440]]]){
  const browser=await engine.launch({headless:true});
  try{
   const tab=await browser.newPage();
   await tab.route(/^https?:\/\//u,route=>route.abort());
   for(const count of [4,6,8]) for(const identity of Object.keys(identities)){
    const project=example(count,14,2),pageId=count===4?'services':'service3';
    project.designIdentity=identity;Object.assign(project.artDirection,identities[identity]);
    project.title='Maison Exemple';
    project.contact={email:'contact@example.test',phone:'+33 1 23 45 67 89'};
    project.pages.find(p=>p.id===pageId).title='Votre communication';
    const mark=project.visuals.gallery.pop();
    project.visuals.logo={...mark,width:500,height:500,alt:'Symbole officiel'};
    const bundle=build(input({project})),url=bundle.pages.find(p=>p.key===pageId);
    const html=bundle.files.find(f=>f.path===url.path).content;
    const css=bundle.files.find(f=>f.path==='assets/site.css').content;
    assert.ok(Buffer.byteLength(css)<262144);
    await tab.setContent(html.replace(/<link rel="stylesheet"[^>]+>/u,'<style>'+css+'</style>'));
    for(const width of widths){
     await tab.setViewportSize({width,height:900});
     const metrics=await tab.evaluate(async()=>{
      await document.fonts.ready; await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const header=document.querySelector('header'),footer=document.querySelector('footer');
      const rect=el=>el.getBoundingClientRect();
      const desktop=rect(header.querySelector('.inrcy-site-nav--desktop')).height>0;
      const luminance=color=>{
       const rgb=color.match(/[\d.]+/gu).slice(0,3).map(n=>Number(n)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
       return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
      };
      const contrast=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
      const topic=document.querySelector('h1').firstChild,r=document.createRange(),word='communication';
      r.setStart(topic,topic.data.indexOf(word));r.setEnd(topic,topic.data.indexOf(word)+word.length);
      return{
       over:document.documentElement.scrollWidth>innerWidth+1,wordLines:new Set([...r.getClientRects()].map(rect=>Math.round(rect.top))).size,
       desktop,brand:rect(header.querySelector('.inrcy-site-brand')).toJSON(),menu:rect(header.querySelector(desktop?'.inrcy-site-nav--desktop':'summary')).toJSON(),
       logoNames:[header,footer].map(region=>[region.querySelector('.inrcy-brand-name')?.textContent,region.querySelector('.inrcy-site-logo')?.alt]),
       contact:footer.querySelector('a[href^="mailto:"]')?.getAttribute('href'),phone:footer.querySelector('a[href^="tel:"]')?.getAttribute('href'),
       linkWidth:rect(footer.querySelector('a[href^="mailto:"]')).width,utility:footer.querySelector('.inrcy-site-footer-utility')?.innerText,
       headerContrast:contrast(getComputedStyle(header.querySelector('.inrcy-site-brand')).color,getComputedStyle(header).backgroundColor),
       footerContrast:contrast(getComputedStyle(footer.querySelector('a[href^="mailto:"] strong')).color,getComputedStyle(footer,'::before').backgroundColor),
       phoneReachable:rect(footer.querySelector('a[href^="tel:"]')).height>=40,
       shell:header.dataset.siteShell,footerShell:footer.dataset.siteShell,
       contactLeft:rect(footer.querySelector('.inrcy-site-footer-contact')).left,navLeft:rect(footer.querySelector('.inrcy-site-footer-nav')).left
      };
     });
     const detail=[engine.name(),count,identity,width].join('/');
     assert.equal(metrics.over,false,detail); assert.equal(metrics.wordLines,1,detail);
     assert.equal(metrics.shell,identity);assert.equal(metrics.footerShell,identity);
     assert.deepEqual(metrics.logoNames,[['Maison Exemple',''],['Maison Exemple','']]);
     assert.doesNotMatch(metrics.utility,/Maison Exemple/);
     assert.equal(metrics.contact,'mailto:contact@example.test');assert.equal(metrics.phone,'tel:+33123456789');
     assert.ok(metrics.headerContrast>=4.5 && metrics.footerContrast>=4.5,detail+' contrast '+metrics.headerContrast+' / '+metrics.footerContrast);
     assert.ok(metrics.linkWidth>100 && metrics.phoneReachable,detail);
     if(metrics.desktop && identity==='luxury') assert.ok(metrics.menu.top>=metrics.brand.bottom-1,detail);
     else assert.ok(metrics.brand.right<=metrics.menu.left+1,detail+' '+JSON.stringify([metrics.brand,metrics.menu,metrics.desktop]));
     if(width>=1101) assert.equal(metrics.contactLeft<metrics.navLeft,identity==='authentic',detail);
     if(!metrics.desktop){
      await tab.locator('header summary').focus();await tab.keyboard.press('Enter');
      assert.equal(await tab.locator('header details[open] nav a:visible').count(),count,detail);
      const here=tab.locator('header details nav a[aria-current="page"]');assert.equal(await here.getAttribute('data-site-page'),pageId);
      await tab.locator('header summary').focus();await tab.keyboard.press('Enter');
     }
    }
    for(const id of ['inrcy-legal-notice','inrcy-privacy']){
      const box=tab.locator('footer #'+id),summary=box.locator('summary');
      await summary.focus();await tab.keyboard.press('Enter');
      assert.equal(await box.evaluate(node=>node.open),true);
      assert.equal(await box.locator('dd').first().innerText(),'Maison Exemple');
      assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    }
    assert.equal(await tab.locator('footer details[open]').count(),1);
    await tab.locator('footer a[href="#inrcy-site-header"]').click();
    assert.equal(await tab.evaluate(()=>document.activeElement?.id),'inrcy-site-header');
    project.artDirection.headerBackground='#203048';
    project.sharedRegions={footer:{background:'#203048'}};
    const customized=build(input({project})).files.find(f=>f.path===url.path).content;
    await tab.setContent(customized.replace(/<link rel="stylesheet"[^>]+>/u,'<style>'+css+'</style>'));
    for(const selector of ['header.inrcy-site-header','footer.inrcy-site-footer']){
     const [bg,fg]=await tab.locator(selector).evaluate(node=>[getComputedStyle(node).backgroundColor,getComputedStyle(node.querySelector('a')).color]);
     assert.equal(bg,'rgb(32, 48, 72)'); assert.equal(fg,'rgb(255, 255, 255)');
    }
   }
  }finally{await browser.close();}
 }
});

test('historical V2 bundles retain their saved HTML, CSS and manifest bytes',()=>{
  assert.equal(build(input({project:compositionProject('graphic',true)})).manifestHash,'93060ee41bc71d87b50af53af82a16fcc2f0cdbd4e0eff3f33f59aa21cffbc8b');
});

test('only an explicit new-program identity round-trips, with the original palette and locally chosen composition',()=>{
  const {parseGeneratedSite}=load('lib/sites/generatedProject.ts');
  const {siteDesignIdentityFromDirection}=load('lib/sites/siteDesignIdentity.ts');
  for(const name of Object.keys(identities)){
    assert.equal(siteDesignIdentityFromDirection('Direction libre\r\n[iNrCy design: '+name+']'),name);
    const project=example(8);
    project.designIdentity=name;
    const stored=parseGeneratedSite(JSON.parse(JSON.stringify(project)));
    assert.equal(stored.designIdentity,name);assert.deepEqual(stored.palette,project.palette);
    stored.pages[0].sections[0].presentation={heroLayout:'stacked',background:'#282741'};
    const adjusted=build(input({project:stored})),html=adjusted.files[0].content;
    assert.match(html,/data-opening="lead"/);assert.match(html,/--block-bg:#282741/);
    assert.ok(Buffer.byteLength(adjusted.files.find(f=>f.path==='assets/site.css').content)<262144);
  }
  assert.equal(siteDesignIdentityFromDirection('Ambiance de luxe'),undefined);
  assert.equal(siteDesignIdentityFromDirection('[iNrCy design: dynamic]\nautre texte'),undefined);
  assert.equal(parseGeneratedSite({...example(8),designIdentity:'other'}),null);
  const historical=compositionProject();assert.equal(Object.hasOwn(parseGeneratedSite(historical),'designIdentity'),false);
  assert.equal(parseGeneratedSite({...historical,designIdentity:'luxury'}),null);
  const globalChange=example(8);globalChange.artDirection.hero='fullbleed';
  assert.equal(compose(globalChange,'home').pageOpening,null);assert.equal(compose(globalChange,'about').pageOpening,'about');
});

test('all six programs admit all three identities, with different physical framing, type and rhythm at each viewport', {timeout:140000},async()=>{
  const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL6WQAAAABJRU5ErkJggg==','base64');
  for(const [engine,width] of [[chromium,1440],[webkit,390]]){
    const browser=await engine.launch({headless:true});
    try {
      const tab=await browser.newPage({viewport:{width,height:width===390?844:900}}),errors=[];
      let site=new Map();
      tab.on('pageerror',error=>errors.push(error.message));
      await tab.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin==='https://atelier.example.test'){
          const css=url.pathname.endsWith('site.css'),key=css?'assets/site.css':url.pathname.slice(1)+'index.html';
          if(site.has(key))return route.fulfill({contentType:css?'text/css':'text/html',body:site.get(key)});
        }
        return url.pathname.endsWith('.webp')?route.fulfill({contentType:'image/png',body:pixel}):route.abort();
      });
      for(let count=3;count<=8;count++){
        const frames=new Set(),typography=new Set(),spacing=new Set();
        for(const [identity,style] of Object.entries(identities)){
          const project=example(count);project.designIdentity=identity;Object.assign(project.artDirection,style);
          const bundle=build(input({project}));site=new Map(bundle.files.map(f=>[f.path,f.content]));
          await tab.goto(bundle.pages[0].url);await tab.evaluate(()=>document.fonts.ready);
          const metrics=await tab.evaluate(()=>{
            const root=document.querySelector('[data-program]'),image=document.querySelector('.inrcy-program-art').getBoundingClientRect();
            const title=getComputedStyle(document.querySelector('h1')),lead=getComputedStyle(document.querySelector('.inrcy-site-lead'));
            return {identity:root.dataset.designIdentity,frame:[image.x,image.y,image.width,image.height].map(Math.round).join('/'),
              typography:[title.fontFamily,title.fontWeight,lead.fontFamily].join('/'),spacing:getComputedStyle(document.querySelector('.inrcy-site-sections')).rowGap,
              accent:getComputedStyle(root).getPropertyValue('--site-accent'),width:document.documentElement.scrollWidth};
          });
          assert.equal(metrics.identity,identity);assert.equal(metrics.width,width);assert.equal(metrics.accent,project.palette.accent);
          frames.add(metrics.frame);typography.add(metrics.typography);spacing.add(metrics.spacing);
        }
        assert.equal(frames.size,3,'image geometry '+width+' / '+count);assert.equal(typography.size,3,'typography '+width+' / '+count);assert.equal(spacing.size,3,'rhythm '+width+' / '+count);
      }
      assert.deepEqual(errors,[]);
    } finally {await browser.close();}
  }
});

test('short brand marks pair with their readable name; a horizontal wordmark names the link once',()=>{
  const project=example(8),id='80000000-0000-4000-8000-000000000022';
  project.title='iNrCy';
  project.visuals.logo={...project.visuals.hero,id,url:project.visuals.hero.url.replace(project.visuals.hero.id,id),width:128,height:128,alt:'iNrCy'};
  const header=()=>build(input({project})).files.find(f=>f.path==='index.html').content.match(/<header class="inrcy-site-header"[\s\S]*?<\/header>/u)[0];
  assert.match(header(),/alt=""[^>]+><span class="inrcy-brand-name">iNrCy<\/span>/u);
  project.visuals.logo.width=512;
  assert.match(header(),/alt="iNrCy"/u);assert.doesNotMatch(header(),/inrcy-brand-name/u);
});

test('the edition assigns each photo once at every budget, prioritizes visual pages and respects local choices',()=>{
  for(const size of [0,1,3,5,7,9,24,30]){
    const project=example(8,size),parts=project.pages.map(page=>compose(project,page.id));
    const ids=parts.flatMap(p=>[p.heroImage,p.companion,...p.sections.flatMap(s=>s.images)].filter(Boolean).map(img=>img.id));
    assert.equal(ids.length,size,'all supplied photos remain visible at '+size);
    assert.equal(new Set(ids).size,size,'no automatic repetition at '+size);
    for(const part of parts.filter(p=>p.page.id==='faq'||p.page.id==='contact'))assert.deepEqual(part.sections.flatMap(s=>s.images),[]);
    if(size>=7)assert.deepEqual(parts.filter(p=>p.heroImage).map(p=>p.heroImage.id.slice(-2)),['01','02','03','04','05']);
    if(size>=7)assert.deepEqual(parts.filter(p=>p.companion).map(p=>p.companion.id.slice(-2)),['06','07']);
  }
  const project=example(8);const before=compose(project,'home');
  project.pages[0].sections[0].presentation={heroLayout:'stacked',heroHeading:'Un titre local',imageIds:[]};
  const after=compose(project,'home');
  assert.equal(after.pageOpening,null);assert.equal(after.heroImage,null);assert.deepEqual(after.sections,before.sections);
  const html=build(input({project})).files.find(f=>f.path==='index.html').content;
  assert.match(html,/data-hero-layout="stacked"/);assert.match(html,/<h1>Un titre local<\/h1>/);
});

test('new offer diptychs show wide uploads at their native ratio on phones and preserve the desktop and portrait compositions',async()=>{
  const project=example(8);
  project.creationProgram.version=2;
  project.designIdentity='dynamic';
  const {heroImage,companion}=compose(project,'service2');
  Object.assign(heroImage,{width:1440,height:900,alt:'Vue des créations'});
  Object.assign(companion,{width:960,height:416,alt:'Choix des voix'});
  const render=()=>{
    const bundle=build(input({project}));
    return {html:bundle.files.find(f=>f.path==='service2/index.html').content,css:bundle.files.find(f=>f.path==='assets/site.css').content};
  };
  const {html,css}=render();
  assert.ok(Buffer.byteLength(css)<262144);
  assert.match(html,/data-wide-pair/);
  project.creationProgram.version=1;
  assert.doesNotMatch(render().html,/data-wide-pair|inrcy-image-enlarge/);
  assert.doesNotMatch(render().css,/inrcy-image-enlarge/);
  project.creationProgram.version=2;
  companion.height=1280;
  assert.doesNotMatch(render().html,/data-wide-pair|inrcy-image-enlarge/);
  companion.height=416;
  const imageBodies=new Map(await Promise.all([project.visuals.hero,...project.visuals.gallery].map(async img=>[
    img.url,await require('sharp')({create:{width:img.width,height:img.height,channels:3,background:'#345667'}}).png().toBuffer()
  ])));
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch({headless:true});
    try{
      const tab=await browser.newPage();
      await tab.route('**/*',route=>{
        const body=imageBodies.get(route.request().url());
        return body?route.fulfill({contentType:'image/png',body}):route.abort();
      });
      await tab.setContent(html.replace(/<link rel="stylesheet"[^>]+>/u,()=>'<style>'+css+'</style>'));
      const pictures=tab.locator('[data-wide-pair] img'),full=tab.locator('[data-wide-pair] a');
      assert.deepEqual(await pictures.evaluateAll(img=>img.map(i=>i.alt)),[heroImage.alt,companion.alt]);
      for(const width of [1440,390,320]){
        await tab.setViewportSize({width,height:900});
        await pictures.evaluateAll(nodes=>Promise.all(nodes.map(img=>img.decode())));
        const [a,b]=await pictures.evaluateAll(nodes=>nodes.map(img=>{
          const box=img.getBoundingClientRect();
          return {x:box.x,y:box.y,width:box.width,height:box.height};
        }));
        if(width===1440){
          assert.ok(b.x>=a.x+a.width);
          assert.equal(await full.first().isVisible(),false);
        }else{
          assert.ok(b.y>=a.y+a.height);
          assert.ok(a.width>width*.85&&b.width>width*.85);
          assert.ok(Math.abs(a.width/a.height-1.6)<.02&&Math.abs(b.width/b.height-960/416)<.02);
          assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth),width);
          const link=tab.getByRole('link',{name:'Agrandir l’image — Choix des voix'});
          assert.equal(await link.getAttribute('href'),companion.url);
          assert.ok((await link.boundingBox()).height>=44);
          await link.focus();
          assert.equal(await link.evaluate(a=>document.activeElement===a),true);
        }
      }
    }finally{await browser.close();}
  }
});

test('program roles, links and contact actions work in the published bundle across desktop and mobile', {timeout:140000},async()=>{
  const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL6WQAAAABJRU5ErkJggg==','base64');
  for(const [engine,width] of [[chromium,1440],[webkit,390]]){
    const browser=await engine.launch({headless:true});
    try {
      const tab=await browser.newPage({viewport:{width,height:width===390?844:900}}),errors=[];
      let site=new Map();
      tab.on('pageerror',error=>errors.push(error.message));
      await tab.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin==='https://atelier.example.test'){
          const css=url.pathname.endsWith('site.css'),key=css?'assets/site.css':url.pathname.slice(1)+'index.html';
          if(site.has(key))return route.fulfill({contentType:css?'text/css':'text/html',body:site.get(key)});
        }
        return url.pathname.endsWith('.webp')?route.fulfill({contentType:'image/png',body:pixel}):route.abort();
      });
      const shapes=new Set();
      for(let count=3;count<=8;count++){
        const project=example(count),bundle=build(input({project}));site=new Map(bundle.files.map(f=>[f.path,f.content]));
        for(const target of bundle.pages){
          await tab.goto(target.url);await tab.evaluate(()=>document.fonts.ready);
          const role=target.key==='home'?project.creationProgram.id:target.key;
          assert.equal(await tab.locator('.inrcy-site-intro').getAttribute('data-page-opening'),role);
          assert.equal(await tab.locator('h1').count(),1);
          assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth),width,role);
          if(target.key==='home'){
            const box=await tab.locator('.inrcy-program-art').boundingBox();
            shapes.add([box.x,box.y,box.width,box.height].map(Math.round).join('/'));
            if(count>=5){
              const offers=tab.locator('.inrcy-program-offers a');
              assert.deepEqual(await offers.locator('strong').allTextContents(),['Le conseil','La collection','Les ateliers']);
              assert.equal(await tab.locator('.inrcy-site-chapters').count(),0);
              await offers.nth(1).click();await tab.waitForURL('**/service2/');await tab.goto(target.url);
            }
            if(count===8){assert.ok(box.y<(width===390?450:580));assert.ok((await tab.getByRole('link',{name:'Voir les offres'}).boundingBox()).y<(width===390?844:900));}
          }
          if(target.key==='faq'){
            const question=tab.locator('.inrcy-site-answer>summary').first();
            assert.ok((await question.boundingBox()).y<(width===390?844:900));
            await question.focus();await question.press('Enter');assert.ok(await tab.locator('.inrcy-site-answer').first().evaluate(el=>el.open));
          }
          if(target.key==='contact'){
            const email=tab.locator('main a[href^="mailto:"]');
            assert.equal(await email.count(),1);assert.ok((await email.boundingBox()).y<(width===390?844:900));
          }
        }
      }
      assert.equal(shapes.size,6,'six distinguishable opening compositions on '+engine.name());assert.deepEqual(errors,[]);
    } finally {await browser.close();}
  }
});
test('immersive interiors use only verified destinations and respect explicit block and image choices',()=>{
 const project=example(8,21,2);project.designIdentity='dynamic';
 const render=(p,id='home')=>load('lib/sites/siteStaticRenderer.ts').renderStaticSiteBody({project:p,pageId:id});
 const previous=render(project);
 assert.doesNotMatch(previous,/inrcy-edition-scene|inrcy-edition-offers/u);
 project.coverStyle='immersive';const html=render(project);
 const directory=html.match(/<ul class="inrcy-edition-offers">([\s\S]*?)<\/ul>/u)?.[1];assert.ok(directory);
 const images=[...directory.matchAll(/<img src="([^"]+)"/gu)].map(match=>match[1]);
 assert.equal(new Set(images).size,3);
 const pages=['services','service2','service3'];
 assert.deepEqual(images,pages.map(id=>compose(project,id).heroImage.url));
 assert.deepEqual([...directory.matchAll(/data-site-page="(.*?)"/gu)].map(match=>match[1]),pages);
 for(const id of pages)assert.match(render(project,id),/data-site-page="contact".*?class="inrcy-site-cta"|class="inrcy-site-cta" href="\/contact\/" data-site-page="contact"/u);
 const section=project.pages[0].sections.find(s=>s.type==='services');
 section.presentation={imageIds:[],background:'#ddeeff'};
 let changed=render(project);assert.match(changed,/data-local-surface="true"[^>]+--block-bg:#ddeeff/u);
 assert.doesNotMatch(changed.match(/<ul class="inrcy-edition-offers">([\s\S]*?)<\/ul>/u)[1],/<img/u);
 section.presentation={layout:'carousel',imageIds:project.visuals.gallery.slice(0,2).map(p=>p.id)};
 changed=render(project);assert.match(changed,/data-local-layout="true"/u);assert.doesNotMatch(changed,/inrcy-edition-offers/u);assert.match(changed,/data-gallery-layout="carousel"/u);
 delete section.presentation;delete project.coverStyle;assert.equal(render(project),previous);
});
test('immersive offer artwork, distinct interiors and the contact close remain usable across browsers', {timeout:90000}, async()=>{
 const project=example(8,21,2);project.designIdentity='dynamic';project.coverStyle='immersive';project.artDirection.typography='architectural';project.palette.accent='#ff7025';
 const bundle=build(input({project}));const css=bundle.files.find(f=>f.path==='assets/site.css').content;
 assert.ok(Buffer.byteLength(css)<=262144,'static hosting CSS limit: '+Buffer.byteLength(css));
 const fs=require('node:fs'),path=require('node:path');
 const output=process.env.INRCY_IMMERSIVE_SECTION_OUTPUT,localPhotos=process.env.INRCY_IMMERSIVE_SECTION_PHOTOS;
 if(output)fs.mkdirSync(output,{recursive:true});
 const photos=localPhotos ? fs.readdirSync(localPhotos).filter(f=>f.endsWith('.webp') && !f.includes('atelier-silex')).sort().map(f=>fs.readFileSync(path.join(localPhotos,f))) : [];
 const fallback=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#be7854"/></svg>');
 for(const [browserType,width] of [[chromium,1440],[webkit,390]]){
  const browser=await browserType.launch({headless:true});
  try {
   const tab=await browser.newPage({viewport:{width,height:width===390?844:900}});tab.setDefaultTimeout(5000);
   await tab.route('**/*',route=>{
    const url=new URL(route.request().url()),resource=bundle.files.find(file=>file.path===(url.pathname.endsWith('site.css')?'assets/site.css':url.pathname.endsWith('/')?url.pathname.slice(1)+'index.html':url.pathname.slice(1)));
    if(url.origin==='https://atelier.example.test'&&resource)return route.fulfill({contentType:resource.path.endsWith('.css')?'text/css':'text/html',body:resource.content});
    if(url.hostname==='jksufvtiyoexnouzlpdp.supabase.co'&&url.pathname.endsWith('.webp')){
     const id=Number(url.pathname.slice(-17,-5));return route.fulfill({contentType:photos.length?'image/webp':'image/svg+xml',body:photos.length?photos[id%photos.length]:fallback});
    }return route.abort();
   });
   await tab.goto('https://atelier.example.test/');const offers=tab.locator('.inrcy-edition-offers');
   const entries=offers.locator('a');assert.equal(await entries.count(),3);
   await offers.scrollIntoViewIfNeeded();
   await offers.locator('img').evaluateAll(imgs=>Promise.all(imgs.map(img=>img.decode())));
   const geometry=await entries.evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect().toJSON()));
   assert.equal(width<740?geometry[1].top>geometry[0].top:geometry[1].left>geometry[0].right,true);
   const tone=await offers.evaluate(el=>getComputedStyle(el.closest('section')).backgroundColor);
   assert.notEqual(tone,'rgb(255, 255, 255)');assert.notEqual(tone,'rgba(0, 0, 0, 0)');
   if(output)await offers.locator('..').screenshot({path:path.join(output,'immersion-offres-'+width+'.png')});
   for(const [id,kind] of [['services','feature'],['service2','gallery'],['service3','reverse']]){
    await tab.goto('https://atelier.example.test/');const link=tab.locator('.inrcy-edition-offers a[data-site-page="'+id+'"]');
    await link.focus();await link.press('Enter');await tab.waitForURL('**/'+id+'/');
    const scene=tab.locator('[data-scene="'+kind+'"]').first();await scene.waitFor();
    assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,id+' '+width);
    assert.ok(await tab.locator('main a[data-site-page="contact"]').count()>0);
   }
   await tab.locator('main a[data-site-page="contact"]').last().click();await tab.waitForURL('**/contact/');
   const close=tab.locator('[data-scene="close"]').last();await close.waitFor();assert.ok(await close.locator('a[href^="mailto:"]').count()>0);
   assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
   if(output)await close.screenshot({path:path.join(output,'immersion-contact-'+width+'.png')});
  }finally{await browser.close();}
 }
});
for (const [engine,width] of [[chromium,1440],[webkit,390]]) {
  test('nine signed design systems produce nine physical openings and editorial rhythms at '+width+'px in '+engine.name(), {timeout:140000}, async()=>{
  const {SITE_DESIGN_SYSTEMS} = load('lib/sites/siteDesignSystems.ts');
  const {systemBlockLayout} = load('lib/sites/siteSystemComposition.ts');
  const {renderStaticSiteBody} = load('lib/sites/siteStaticRenderer.ts');
  const {mkdirSync, readFileSync, readdirSync} = require('node:fs');
  const path = require('node:path');
  const output = process.env.INRCY_SYSTEM_RENDER_OUTPUT;
  const localPhotos = process.env.INRCY_IMMERSIVE_SECTION_PHOTOS;
  const photos = localPhotos ? readdirSync(localPhotos).filter(f=>f.endsWith('.webp') && !f.includes('atelier-silex')).sort().map(f=>readFileSync(path.join(localPhotos,f))) : [];
  const fallback = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#c6a792"/></svg>';
  if (output) mkdirSync(output,{recursive:true});
    const browser = await engine.launch({headless:true});
    try {
      const viewport = {width,height:width===390?844:900};
      const tab = await browser.newPage({viewport});
      const geometries = new Set(), rhythms = new Set();
      let siteFiles = new Map();
      await tab.route('**/*',route=>{
        const url = new URL(route.request().url());
        if (url.origin === 'https://atelier.example.test') {
          const css = url.pathname.endsWith('site.css');
          const filePath = css ? 'assets/site.css' : url.pathname.slice(1)+'index.html';
          if (siteFiles.has(filePath)) return route.fulfill({contentType:css?'text/css':'text/html',body:siteFiles.get(filePath)});
        }
        if (url.pathname.endsWith('.webp')) {
          const i = Number(url.pathname.slice(-17,-5)) || 0;
          return route.fulfill({contentType:photos.length?'image/webp':'image/svg+xml',body:photos.length?photos[i%photos.length]:fallback});
        }
        return route.abort();
      });
      for (const system of SITE_DESIGN_SYSTEMS) {
        const project = example(system.pages,18,2);
        project.designIdentity = {luxe:'luxury',dynamique:'dynamic',authentique:'authentic'}[system.style];
        Object.assign(project.artDirection,identities[project.designIdentity]);
        project.designSystem = system.id;
        project.artDirection.header = "minimal";
        for (const [pageIndex,plan] of project.artDirection.sections.entries()) {
          const page = project.pages[pageIndex];
          plan.layouts = plan.layouts.map((layout,index)=>systemBlockLayout(system,index,page.sections[index].type,layout));
        }
        project.artDirection.header='minimal';
        const bundle = build(input({project}));
        siteFiles = new Map(bundle.files.map(f=>[f.path,f.content]));
        assert.ok(Buffer.byteLength(siteFiles.get('assets/site.css'))<=262144,system.id+' CSS limit');
        await tab.goto(bundle.pages[0].url);
        const site = tab.locator('.inrcy-site');
        assert.equal(await site.getAttribute('data-design-system'),system.id);
        const mast=site.locator('header[data-system-shell]'),end=site.locator('footer[data-system-shell]');
        assert.equal(await mast.getAttribute('data-system-shell'),system.header);
        assert.equal(await end.getAttribute('data-system-shell'),system.footer);
        assert.equal(await mast.getAttribute('data-header-override'),null);
        if (width===390) {
          const label=await mast.locator('a[data-site-page="contact"]').evaluate(el=>{
            const range=document.createRange();
            range.selectNodeContents(el.firstChild);
            return {text:range.toString(),lines:range.getClientRects().length};
          });
          assert.equal(label.lines,1,system.id+' keeps the mobile header action on one line: '+label.text);
        }
        if(system.id==='dynamique-8'||system.id==='luxe-4'){
          const before=renderStaticSiteBody({project,pageId:'home'}).split('<footer')[1];
          for(const header of ['framed','split']){
            const edited={...project,artDirection:{...project.artDirection,header}};
            const body=renderStaticSiteBody({project:edited,pageId:'home'});
            assert.ok(body.includes('data-header-override="'+header+'"'));
            assert.equal(body.split('<footer')[1],before);
          }
        }
        for(const element of [mast,end]){
          assert.equal(await element.locator('a[data-site-page="home"]').count(),1);
          assert.equal(await element.locator('a[data-site-page="contact"]').count(),1);
        }
        assert.equal(await end.locator('details > summary').count(),2);
        const menu=mast.locator('summary');
        if(await menu.isVisible()){
          await menu.focus();await tab.keyboard.press('Enter');
          assert.equal(await mast.locator('details[open] nav a:visible').count(),system.pages-2);
          await tab.keyboard.press('Enter');
        }else assert.equal(await mast.locator('nav:visible a').count(),system.pages-2);
        const legal=end.locator('#inrcy-legal-notice summary');await legal.focus();await tab.keyboard.press('Space');
        assert.ok(await end.locator('#inrcy-legal-notice').evaluate(el=>el.open));
        await tab.keyboard.press('Space');await end.locator('a[href="#inrcy-site-header"]').click();
        const home = site.locator('.inrcy-system-opening,.inrcy-cover');
        assert.equal(await home.count(),1,system.id+' home');
        await site.locator('img').evaluateAll(images=>Promise.all(images.map(i=>{i.loading='eager';return i.decode();})));
        const geometry = await home.evaluate(opening=>{
          const box = element => {
            const rect=element.getBoundingClientRect();
            const parent=opening.getBoundingClientRect();
            return [rect.x-parent.x,rect.y-parent.y,rect.width,rect.height].map(Math.round);
          };
          return {
            title:box(opening.querySelector('h1')),
            art:box(opening.querySelector('figure')),
            action:box(opening.querySelector('.inrcy-site-cta')),
          };
        });
        assert.ok(geometry.title[2]>100 && geometry.art[2]>60 && geometry.action[2]>50,system.id);
        geometries.add(JSON.stringify(geometry));
        rhythms.add(['story','services','values'].map((type,i)=>systemBlockLayout(system,i,type)).join(','));
        const overflow = await tab.evaluate(()=>[...document.querySelectorAll("body *")].filter(el=>el.getBoundingClientRect().right>innerWidth+1).slice(0,8).map(el=>el.tagName+"."+el.className+" inside "+el.parentElement?.className+" ["+el.closest("section")?.dataset.layout+"] "+Math.round(el.getBoundingClientRect().right)));
        assert.ok(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),system.id+" "+width+" "+overflow.join(", "));
        if (output) await tab.screenshot({path:path.join(output,system.id+'-'+width+'.png')});
        for (const entry of bundle.pages.slice(1)) {
          await tab.goto(entry.url);
          assert.equal(await site.getAttribute('data-design-system'),system.id);
          assert.equal(await site.locator('main h1').count(),1);
          assert.ok(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),system.id+'/'+entry.key);
        }
        const originalHero = project.artDirection.hero;
        project.artDirection.hero = originalHero === 'stacked' ? 'split' : 'stacked';
        const switched=renderStaticSiteBody({project,pageId:'home'});
        assert.doesNotMatch(switched,/class="inrcy-system-opening"|class="inrcy-site-intro inrcy-cover"/u, 'global hero layout on '+system.id);
        project.artDirection.hero = originalHero;
        const homePage=project.pages.find(p=>p.id==='home');
        const hero=homePage.sections.find(s=>s.type==='hero');
        hero.presentation={heroLayout:'split',imageIds:[]};
        const block=homePage.sections.find(s=>s!==hero && s.type!=='contact');
        const plan=project.artDirection.sections.find(entry=>entry.pageId==='home');
        const blockIndex=homePage.sections.indexOf(block);
        const explicit=plan.layouts[blockIndex]==='index'?'diptych':'index';
        plan.layouts[blockIndex]=explicit;
        const updated=renderStaticSiteBody({project,pageId:'home'});
        assert.ok(updated.includes('class="inrcy-project-section" id="inrcy-section-home-'+(blockIndex+1)+'" data-section="'+block.type+'" data-layout="'+explicit+'"'));
        block.presentation={layout:'bento',density:'brief',background:'#515b61'};
        const changed=renderStaticSiteBody({project,pageId:'home'});
        assert.doesNotMatch(changed,/class="inrcy-system-opening"|class="inrcy-site-intro inrcy-cover"/u);
        assert.match(changed,/data-layout="bento" data-density="brief" data-local-layout="true"/u);
        assert.match(changed,/--block-bg:#515b61/u);
      }
      assert.equal(geometries.size,9,'nine measured compositions at '+width+'px');
      assert.equal(rhythms.size,9,'nine signed block sequences');
    } finally { await browser.close(); }
  });
}

test('extending a signed system adapts only its defaults and retains locally approved layouts, photos and copy',()=>{
  const {mergeSiteProjectRevision} = load('lib/sites/siteProjectRedesign.ts');
  const {siteDesignSystemFor} = load('lib/sites/siteDesignSystems.ts');
  const {systemBlockLayout} = load('lib/sites/siteSystemComposition.ts');
  const edition = count=>{
    const project = example(count,12,2), system = siteDesignSystemFor(count,'dynamic');
    Object.assign(project,{designIdentity:'dynamic',designSystem:system.id});
    project.artDirection.header='minimal';
    project.artDirection.sections.forEach((plan,p)=>{
      plan.layouts=plan.layouts.map((layout,index)=>systemBlockLayout(system,index,project.pages[p].sections[index].type,layout));
    });
    project.seo={pages:project.pages.map(page=>({id:page.id,title:page.title,description:page.title}))};
    return project;
  };
  let project=edition(4);
  const original=project.pages[0];
  const imageId=project.visuals.hero.id;
  original.sections[1].presentation={imageIds:[imageId],background:'#332211'};
  const home=project.artDirection.sections[0];
  home.layouts[1]='carousel';
  project.artDirection.header='framed';
  for (const count of [6,8]) {
    const next=edition(count);
    project=mergeSiteProjectRevision(project,{mode:'extend',pageCount:count,designIdentity:'dynamic'},next);
    assert.equal(project.designSystem,'dynamique-'+count);
    assert.equal(project.coverStyle,count===8?'immersive':undefined);
    assert.deepEqual(project.pages[0],original);
    assert.equal(project.artDirection.sections[0].layouts[1],'carousel');
    assert.equal(project.artDirection.header,'framed');
    assert.equal(project.artDirection.hero,siteCreationProgram(count,2).hero);
    const target=siteDesignSystemFor(count,'dynamic');
    const page=project.pages[0], index=2;
    assert.equal(project.artDirection.sections[0].layouts[index],systemBlockLayout(target,index,page.sections[index].type));
    assert.deepEqual(project.pages[0].sections[1].presentation,{imageIds:[imageId],background:'#332211'});
  }
});
test('signed regional drawings remain legible on a phone and desktop and load no external map resources', {timeout:60000},async()=>{
  const p=example(8,0,2);
  Object.assign(p,{designIdentity:'dynamic',designSystem:'dynamique-8',serviceAreas:['Région Bretagne','Finistère','Ville de Vienne']});
  const body=load('lib/sites/siteStaticRenderer.ts').renderStaticSiteBody({project:p,pageId:'area'});
  const css=load('lib/sites/siteStaticStyles.ts').staticSiteStylesFor(p);
  assert.ok(Buffer.byteLength(css)<=262144);
  for(const [engine,width] of [[chromium,1440],[webkit,390]]) {
    const browser=await engine.launch({headless:true});
    try {
      const tab=await browser.newPage({viewport:{width,height:844}});
      const requests=[];
      await tab.route('**/*',route=>{requests.push(route.request().url());return route.abort();});
      await tab.setContent('<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style>'+body);
      const area=tab.locator('.inrcy-territory');
      const maps=area.locator('g[data-territory-code]');
      assert.equal(await maps.count(),2);
      const first=await maps.first().boundingBox();
      assert.ok(first.width>70&&first.height>65);
      assert.equal(await area.locator('iframe').count(),0);
      assert.equal(await area.locator('a').first().getAttribute('href'),'https://github.com/gregoiredavid/france-geojson');
      assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
      assert.deepEqual(requests,[]);
      if(process.env.INRCY_SYSTEM_RENDER_OUTPUT) await area.screenshot({path:require('node:path').join(process.env.INRCY_SYSTEM_RENDER_OUTPUT,'territoires-'+width+'.png')});
    } finally {await browser.close();}
  }
});
function longFormExample(system) {
 const project=example(system.pages,41,2);
 project.designIdentity={luxe:'luxury',dynamique:'dynamic',authentique:'authentic'}[system.style];
 Object.assign(project.artDirection,identities[project.designIdentity]);project.designSystem=system.id;project.editorialVolume='long-form-v1';
 const compose=load('lib/sites/siteSystemComposition.ts').systemBlockLayout;
 const photos=[project.visuals.hero,...project.visuals.gallery];let nextPhoto=0;
 project.serviceAreas=['Loire-Atlantique'];
 const vocab='Pour examiner le passage entre les pièces nous comparons les dimensions disponibles la place du meuble et la manière dont la lumière atteint le plan de travail'.split(' ');
 for(const [pageIndex,page] of project.pages.entries()){
  const settings=project.artDirection.sections[pageIndex],total=['home','services','service2','service3','approach'].includes(page.id)?1500:900;
  const wanted=total===1500?6:page.id==='faq'?5:4;
  const original=page.sections;
  page.sections=Array.from({length:wanted},(_,i)=>structuredClone(i===0?original[0]:i===wanted-1?original.at(-1):original[1]));
  for(const key of ['layouts','density','media'])settings[key]=page.sections.map((_,i)=>settings[key][Math.min(i,settings[key].length-1)]);
  for(const [index,block] of page.sections.entries()){
   settings.layouts[index]=compose(system,index,block.type,settings.layouts[index]);
   const marker=page.id+'q'+index, count=page.sections.length;
   block.items=Array.from({length:6},(_,n)=>'Repère '+marker+' : du mobilier à conserver et son dégagement '+marker+'fin'+n);
   const itemWords=block.items.join(' ').split(/\s+/u).length;
   const bodyWords=Math.floor(total/count)+(index<total%count?1:0)-itemWords;
   const words=Array.from({length:bodyWords},(_,n)=>vocab[(n+index+pageIndex)%vocab.length]);
   for(let n=0;n<words.length;n+=55)words[n]='Paragraphe'+marker+'k'+n;
   words[words.length-1]='FinDuCorps'+marker;
   const paras=[];for(let n=0;n<words.length;n+=55)paras.push(words.slice(n,n+55).join(' '));
   block.body=paras.join('\n\n');
   if(page.id!=='area'||index>0)block.presentation={imageIds:[photos[nextPhoto++].id]};
  }
 }
 return project;
}

test('nine signed systems align section edges, service triptychs and Contact from phone to ultrawide', {timeout:140000}, async()=>{
 const systems=load('lib/sites/siteDesignSystems.ts').SITE_DESIGN_SYSTEMS;
 const browser=await chromium.launch();
 try {
  const tab=await browser.newPage({reducedMotion:'reduce'});await tab.route(/^https?:\/\//u,r=>r.abort());
  for(const system of systems){
   const project=longFormExample(system);project.artDirection.rhythm='progressive';
   // The long-copy fixture repeats a story to exercise all six text slots.
   // Here use the actual programme's services section to exercise the directory.
   const directoryIndex=siteCreationProgram(system.pages,2).pages[0].blocks.findIndex(block=>block.type==='services');
   const directory=project.pages[0].sections[directoryIndex];directory.type='services';delete directory.presentation;
   const bundle=build(input({project})),files=new Map(bundle.files.map(f=>[f.path,f.content]));
   for(const id of ['home',system.pages===4?'services':'service2','contact']){
    const raw=files.get(id==='home'?'index.html':id+'/index.html');
    await tab.setContent(raw.replace(/<link rel="stylesheet"[^>]+>/u,()=>'<style>'+files.get('assets/site.css')+'</style>'),{waitUntil:'domcontentloaded'});
    for(const width of [320,768,1440,2560]){
     await tab.setViewportSize({width,height:900});
     const metrics=await tab.evaluate(()=>{
      const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width};};
      const main=rect(document.querySelector('main')),sections=document.querySelector('.inrcy-site-sections');
      const boxes=[...sections.children].filter(e=>e.matches('section,article,.inrcy-visual-index,.inrcy-editorial-pair')).map(rect);
      const cards=[...sections.querySelectorAll('a.inrcy-offer-card')];
      return {main,boxes,total:document.documentElement.scrollWidth,viewport:document.documentElement.clientWidth,offerView:cards[0]?.closest('ul')?.dataset.offerView,
       cards:cards.map(a=>({box:rect(a),cta:rect(a.querySelector('.inrcy-offer-link')),rule:getComputedStyle(a).borderTopColor,href:a.dataset.sitePage})),
       form:document.querySelector('.inrcy-contact-opening form')&&rect(document.querySelector('.inrcy-contact-opening form'))};
     });
     const msg=system.id+'/'+id+' at '+width;
     assert.ok(metrics.boxes.length>0,msg);assert.ok(metrics.total<=width+1,msg+' overflow');
     assert.ok(metrics.main.left>=14&&metrics.main.left<=49,msg+' main gutter '+metrics.main.left);
     assert.ok(Math.abs(metrics.main.left-(metrics.viewport-metrics.main.right))<=1,msg+' asymmetric gutter');
     for(const box of metrics.boxes)assert.ok(Math.abs(metrics.main.left-box.left)<=1&&Math.abs(metrics.main.right-box.right)<=1,msg+' inset '+JSON.stringify(box));
     if(id==='home'&&system.pages>4){
      assert.deepEqual(metrics.cards.map(c=>c.href),['services','service2','service3'],msg);
      assert.equal(new Set(metrics.cards.map(c=>c.rule)).size,3,msg+' three tonal rules above open offer links');
      const first=metrics.cards[0];
      for(const [i,card] of metrics.cards.entries()){
       if(metrics.offerView==='catalogue'){
        assert.ok(Math.abs(card.box.width-first.box.width)<=1,msg+' full-width directory rows');
        if(i>0)assert.ok(card.box.top>=metrics.cards[i-1].box.bottom-1,msg+' successive directory rows');
       }else if(metrics.offerView==='mosaic'&&width>740){
        if(i>0)assert.ok(card.box.left>=first.box.right-1,msg+' companion offer column');
        if(i===2)assert.ok(card.box.top>=metrics.cards[1].box.bottom-1,msg+' stacked companion offers');
       }else if(width>740){
        assert.ok(Math.abs(card.box.top-first.box.top)<1&&Math.abs(card.box.bottom-first.box.bottom)<1,msg+' equal card height');
        assert.ok(Math.abs(card.cta.bottom-first.cta.bottom)<1,msg+' CTA baseline');
        assert.ok(Math.abs(card.box.width-first.box.width)<=1,msg+' card columns');
       }else if(i>0)assert.ok(card.box.top>metrics.cards[i-1].box.bottom&&Math.abs(card.box.left-first.box.left)<=1,msg+' stacked cards');
      }
     }
     if(id==='contact'){assert.ok(metrics.form.width<=921,msg+' width of fields');assert.ok(metrics.form.left>=metrics.main.left,msg);}
    }
   }
  }
 }finally{await browser.close();}
});

test('editorial portraits share the page with real copy and reflow in a narrow article, with and without a photograph',{timeout:60000},async()=>{
 const system=load('lib/sites/siteDesignSystems.ts').siteDesignSystemFor(8,'dynamic');
 const project=longFormExample(system),about=project.pages.find(page=>page.id==='about');
 // Local choices on adjacent blocks leave the automatic article at its natural full width.
 for(const index of [0,2])about.sections[index].presentation.density='brief';
 const portrait=project.visuals.gallery.find(image=>image.id===about.sections[1].presentation.imageIds[0]);
 Object.assign(portrait,{width:1024,height:1536,alt:'Une céramiste présente une pièce en grès bleu'});
 const phrase='La lumière de la vitrine permet de distinguer la matière et le geste de la céramiste. ';
 const paragraphs=Array.from({length:5},(_,i)=>'Lecture '+(i+1)+'. '+phrase.repeat(4).trim());
 Object.assign(about.sections[1],{title:'Une pièce en vitrine, deux lecteurs',body:paragraphs.join('\n\n'),items:[],cta:{action:'contact',label:'Parler de la vitrine'}});
 about.sections[3].presentation={imageIds:[]};
 Object.assign(about.sections[3],{body:'Relire la description du vase.',items:[]});
 const files=new Map(build(input({project})).files.map(file=>[file.path,file.content]));
 const html=files.get('about/index.html').replace(/<link rel="stylesheet"[^>]+>/u,()=>'<style>'+files.get('assets/site.css')+'</style>');
 for(const [engine,width] of [[chromium,1440],[webkit,390]]){
  const browser=await engine.launch({headless:true});
  try{
   const tab=await browser.newPage({viewport:{width,height:860}});await tab.route(/^https?:\/\//u,route=>route.abort());await tab.setContent(html);
   const article=tab.locator('#inrcy-section-about-2'),grid=article.locator('.inrcy-article-grid');
   assert.equal(await grid.getAttribute('data-frame'),'portrait');
   assert.equal(await article.locator('img').getAttribute('alt'),portrait.alt);
   assert.deepEqual(await article.locator('p').allTextContents(),paragraphs);
   const noPhoto=tab.locator('#inrcy-section-about-4');
   assert.equal(await noPhoto.locator('[data-frame=text][data-copy-length=short]').count(),1);
   assert.equal(await noPhoto.locator('.inrcy-article-art').count(),0);
   const coordinates=()=>article.evaluate(section=>{
    const box=n=>{const b=n.getBoundingClientRect();return {x:b.x,right:b.right,y:b.y,bottom:b.bottom,width:b.width,height:b.height};};
    return {heading:box(section.querySelector('h2')),photo:box(section.querySelector('.inrcy-article-art figure')),
     text:[...section.querySelectorAll('p')].map(box),mode:getComputedStyle(section.querySelector('.inrcy-article-grid')).display};
   });
   if(width===1440){
    const {heading,photo,text,mode}=await coordinates();
    assert.equal(mode,'grid');assert.ok(heading.bottom<=text[0].y+1 && text[0].y-heading.bottom<52);
    for(const paragraph of text.slice(0,2)){
     assert.ok(paragraph.y<photo.bottom && paragraph.bottom>photo.y);
     assert.ok(paragraph.right<=photo.x || paragraph.x>=photo.right);
    }
    // A neighbouring feature or the studio preview can narrow this block on a wide screen.
    await article.evaluate(section=>section.style.inlineSize='530px');
   }
   const {photo,text,mode}=await coordinates();assert.equal(mode,'block');
   assert.ok(text[0].bottom<=photo.y+1 && photo.bottom<=text[1].y+1);
   assert.ok(photo.height>=photo.width*.75 && photo.height<=353);
   const action=article.getByRole('link',{name:'Parler de la vitrine'});await action.focus();
   assert.equal(await action.evaluate(el=>el===document.activeElement),true);
   assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
   const singleSentence=structuredClone(project),longBlock=singleSentence.pages.find(page=>page.id==='about').sections[1];
   longBlock.body='Les détails visibles dans la vitrine '.repeat(60).trim()+'.';
   const body=load('lib/sites/siteStaticRenderer.ts').renderStaticSiteBody({project:singleSentence,pageId:'about'});
   await tab.setContent('<style>'+files.get('assets/site.css')+'</style>'+body);
   const wrapped=tab.locator('#inrcy-section-about-2 [data-wrap-art]');
   assert.equal(await wrapped.locator('p').textContent(),longBlock.body);
   assert.equal(await wrapped.locator('img').count(),1);
   assert.ok(await wrapped.evaluate(element=>element.querySelector('p').getBoundingClientRect().bottom>=element.querySelector('figure').getBoundingClientRect().bottom));
  }finally{await browser.close();}
 }
});

test('a progressive short service page keeps its third coloured statement on the same edges in Safari', {timeout:80000}, async()=>{
 const system=load('lib/sites/siteDesignSystems.ts').siteDesignSystemFor(8,'dynamic');
 const project=longFormExample(system);delete project.editorialVolume;project.artDirection.rhythm='progressive';
 const service=project.pages.find(item=>item.id==='service2');
 for(const section of service.sections){
  section.body='Une présentation du service et de ses conditions.';
  section.presentation={layout:'statement',background:'#c5ffe5'};
 }
 service.sections[1].presentation={layout:'split'};
 const browser=await webkit.launch();
 try {
  const tab=await browser.newPage();await tab.route(/^https?:\/\//u,r=>r.abort());
  for(const signed of [true,false]){
   const site=structuredClone(project);if(!signed)delete site.designSystem;
   const files=new Map(build(input({project:site})).files.map(f=>[f.path,f.content]));
   await tab.setContent(files.get('service2/index.html').replace(/<link rel="stylesheet"[^>]+>/u,()=>'<style>'+files.get('assets/site.css')+'</style>'),{waitUntil:'domcontentloaded'});
   const statement=tab.locator('.inrcy-site-sections>[data-layout="statement"]:nth-child(3n)').first();assert.equal(await statement.count(),1);
   for(const width of [390,1440]){
    await tab.setViewportSize({width,height:900});
    const frame=await tab.locator('.inrcy-site-sections').boundingBox(),rect=await statement.boundingBox();
    assert.ok(Math.abs(rect.width-frame.width*(signed||width===390?1:.9))<1);
    assert.ok(Math.abs(rect.x-frame.x-(signed||width===390?0:frame.width*.1))<1);
    if(signed){
     const painted=tab.locator('.inrcy-project-section[data-color-block=tint]').first();
     assert.deepEqual(await painted.evaluate(el=>{const style=getComputedStyle(el,'::before');return [style.left,style.right];}),['0px','0px']);
    }
   }
  }
 }finally{await browser.close();}
});

test('printed covers fit long titles, preserve portrait uploads, and never lose their opening image in WebKit', {timeout:90000}, async()=>{
 const {SITE_DESIGN_SYSTEMS}=load('lib/sites/siteDesignSystems.ts');
 const {renderStaticSiteBody}=load('lib/sites/siteStaticRenderer.ts');
 const {staticSiteStylesFor}=load('lib/sites/siteStaticStyles.ts');
 const browser=await webkit.launch();
 try {
  const tab=await browser.newPage({reducedMotion:'reduce'});
  await tab.route('**/*',route=>route.abort());
  for(const system of SITE_DESIGN_SYSTEMS) {
   const project=longFormExample(system),page=project.pages[0],hero=page.sections[0];
   page.title='Rénover votre maison en pierre à Châteauneuf-du-Pape et ses environs';
   hero.items=[];hero.body='Une visite aide à repérer les pierres à remplacer et les joints à préserver.';
   hero.cta={label:'Choisir une prestation',action:'services'};
   const css=staticSiteStylesFor(project,false);
   const loadHome=async()=>{
    const body=renderStaticSiteBody({project,pageId:'home'});
    await tab.setContent('<!DOCTYPE html><style>body{margin:0}'+css+'</style>'+body,{waitUntil:'domcontentloaded'});
   };
   await loadHome();
   const cover=tab.locator('main > :is(.inrcy-system-opening,.inrcy-cover)');
   assert.equal(await cover.locator('[data-cover-title=long] h1').textContent(),page.title,system.id);
   assert.notEqual(await cover.locator('h1').evaluate(el=>getComputedStyle(el).hyphens),'auto',system.id+' avoids automatic mid-word breaks on long headlines');
   for(const width of [320,1024]){
    await tab.setViewportSize({width,height:820});
    const sizing=await cover.evaluate(el=>{
     const title=el.querySelector('h1'),cta=el.querySelector('.inrcy-site-cta');
     return {height:el.querySelector('figure').getBoundingClientRect().height,button:cta.getBoundingClientRect().height,
      size:parseFloat(getComputedStyle(title).fontSize),overflow:document.documentElement.scrollWidth>innerWidth+1};
    });
    assert.ok(sizing.height>=100&&!sizing.overflow&&sizing.button>=44&&sizing.size<=(width===320?32:75),system.id+' '+width+' '+JSON.stringify(sizing));
   }
   Object.assign(project.visuals.hero,{width:800,height:1200});
   hero.presentation={imageIds:[project.visuals.hero.id]};
   await loadHome();
   assert.equal(await cover.locator('figure img').evaluate(el=>getComputedStyle(el).objectFit),'contain',system.id);
   hero.presentation={imageIds:[],background:'#352123'};
   await loadHome();
   assert.equal(await cover.locator('figure,.inrcy-cover-mark').count(),0,system.id);
   assert.ok((await cover.locator('h1').boundingBox()).width>160,system.id+' empty title column');
  }
 }finally{await browser.close();}
});

test('all nine signed stylesheets keep room for editorial modules and retain local hero styles on different pages',()=>{
 const {SITE_DESIGN_SYSTEMS}=load('lib/sites/siteDesignSystems.ts');
 const {staticSiteStylesFor}=load('lib/sites/siteStaticStyles.ts');
 const layouts=['split','fullbleed','editorial','panorama','stacked'];
 for(const system of SITE_DESIGN_SYSTEMS){
  const project=longFormExample(system),base=staticSiteStylesFor(project,false);
  assert.ok(Buffer.byteLength(base)<=262144-2500,system.id+' base '+Buffer.byteLength(base));
  for(const [index,page] of project.pages.entries()){
   page.sections[0].type='hero';
   page.sections[0].presentation={heroLayout:layouts[index%layouts.length]};
  }
  const custom=staticSiteStylesFor(project,false);
  assert.ok(Buffer.byteLength(custom)<=262144,system.id+' overrides '+Buffer.byteLength(custom));
  for(const layout of layouts.slice(0,system.pages)){
   const selector='[data-hero-layout="'+layout+'"]';
   if(load('lib/sites/siteStaticStylesV2.ts').SITE_STATIC_V2_CSS.includes(selector))assert.ok(custom.includes(selector),system.id+'/'+layout);
  }
 }
});

test('long editorial volume strictly follows a signed system, survives targeted edits, and retains historical limits',()=>{
 const system=load('lib/sites/siteDesignSystems.ts').siteDesignSystemFor(8,'luxury');
 const parse=load('lib/sites/generatedProject.ts').parseGeneratedSite,refine=modules({'./access':{SiteApiError:Error}})('lib/sites/siteBlockRefinement.ts').siteBlockRefinement;
 const project=longFormExample(system);assert.equal(parse(project)?.editorialVolume,'long-form-v1');
 for(const edit of [{editorialVolume:'other'},{designSystem:undefined},{editorialVolume:undefined}])assert.equal(parse({...project,...edit}),null);
 const extension=structuredClone(project);delete extension.designSystem;assert.equal(parse(extension)?.editorialVolume,'long-form-v1');
 const old=structuredClone(project);delete old.editorialVolume;old.pages[0].sections[0].body='mot '.repeat(306);assert.equal(parse(old),null);
 const page=project.pages.find(p=>p.id==='contact'),target={pageId:'contact',sectionIndex:0,part:'text'};
 const block=refine(project,target),body='mot '.repeat(1850)+'dernier',item='repère '.repeat(44)+'dernier';
 page.sections[0]=block.apply({changes:[{field:'body',value:body},{field:'items',value:[item]}]},()=>{});
 assert.ok(parse(project));assert.throws(()=>refine(old,target).apply({changes:[{field:'body',value:body}]},()=>{}));
 assert.throws(()=>block.apply({changes:[{field:'body',value:'x'.repeat(7501)}]},()=>{}));
 page.sections[0].items=['x'.repeat(361)];assert.equal(parse(project),null);
});

for(const [engine,width] of [[chromium,1440],[webkit,390]])test('all nine signed long-form sites show every paragraph and list ending, without opening FAQ items, at '+width+'px',{timeout:150000},async()=>{
 const systems=load('lib/sites/siteDesignSystems.ts').SITE_DESIGN_SYSTEMS,browser=await engine.launch({headless:true});
 try {
  const tab=await browser.newPage({viewport:{width,height:860},reducedMotion:'reduce'});await tab.route(/^https?:\/\//u,r=>r.abort());
  for(const system of systems){
   const project=longFormExample(system),bundle=build(input({project})),files=new Map(bundle.files.map(f=>[f.path,f.content]));
   const css=files.get('assets/site.css');assert.ok(Buffer.byteLength(css)<=262144,system.id+' CSS '+Buffer.byteLength(css));
   assert.ok(bundle.files.reduce((sum,f)=>sum+Buffer.byteLength(f.content),0)<=1048576);
   for(const page of project.pages){
    const rawHtml=files.get(page.id==='home'?'index.html':page.id+'/index.html');assert.ok(Buffer.byteLength(rawHtml)<262144);
    await tab.setContent(rawHtml.replace(/<link rel="stylesheet"[^>]+>/u,()=>'<style>'+css+'</style>'),{waitUntil:'domcontentloaded'});
    const obs=await tab.evaluate(({id,count})=>{
     const main=document.querySelector('main'),fail=[];
     for(let index=0;index<count;index++){
      const section=document.getElementById('inrcy-section-'+id+'-'+(index+1)),mark=id+'q'+index;
      for(const token of ['FinDuCorps'+mark,...Array.from({length:6},(_,n)=>mark+'fin'+n)]){
       if(!section?.innerText.includes(token)){fail.push('missing '+token);continue;}
       const walker=document.createTreeWalker(section,NodeFilter.SHOW_TEXT);
       while(walker.nextNode()){
        const node=walker.currentNode,i=node.textContent.indexOf(token);if(i<0)continue;
        const range=new Range();range.setStart(node,i);range.setEnd(node,i+token.length);const r=range.getBoundingClientRect();
        if(r.width<=0||r.height<=0||r.right>innerWidth+1||r.left<-.5)fail.push('clipped '+token);
        break;
       }
      }
     }
     const media=[...main.querySelectorAll('[id^="inrcy-section-"]')].map(el=>el.querySelectorAll('img,.inrcy-territory-art').length);
     if(innerWidth>=781)for(const article of main.querySelectorAll('.inrcy-article[data-illustrated=true]:is([data-reading-layout=portrait],[data-reading-layout=inset],.inrcy-article-opening)')){
      const heading=article.querySelector('.inrcy-article-copy>:is(.inrcy-article-heading,h2)'),copy=article.querySelector('.inrcy-article-copy>p,.inrcy-article-copy>.inrcy-reading>p');
      if(heading&&copy&&copy.getBoundingClientRect().top-heading.getBoundingClientRect().bottom>52)fail.push('gap after heading '+article.id);
     }
     return {fail,media,words:main.innerText.split(/\s+/u).length,overflow:document.documentElement.scrollWidth>innerWidth+1,paras:main.querySelectorAll('.inrcy-reading>p,.inrcy-article-copy>p,.inrcy-article-tail>p').length,closed:main.querySelectorAll('details.inrcy-site-answer:not([open])').length};
    },{id:page.id,count:page.sections.length});
    const expected=['home','services','service2','service3','approach'].includes(page.id)?1500:900;
    assert.ok(obs.words>=expected,system.id+' '+page.id+' '+obs.words+'/'+expected);
    assert.ok(obs.paras>=page.sections.length*2);
    assert.deepEqual(obs.media,Array(page.sections.length).fill(1),system.id+' '+page.id+' one dedicated visual per explicitly illustrated block');
    assert.deepEqual({fail:obs.fail,overflow:obs.overflow,closed:obs.closed},{fail:[],overflow:false,closed:0},system.id+' '+page.id);
    if(page.id==='contact'){
     assert.equal(await tab.locator('main h1').count(),1,system.id);
     assert.equal(await tab.getByRole('form').count(),1,'one labelled contact form');
     const field=await tab.locator('.inrcy-contact-opening input[name="name"]').boundingBox();
     assert.ok(field && field.y>=0 && field.y+field.height<=860,system.id+' first field entirely within first screen');
    }
   }
  }
 }finally{await browser.close();}
});

test('AI alignments, local colours and media placement survive validation, preview and publication for each design', {timeout:110000},async()=>{
 const {SITE_DESIGN_SYSTEMS}=load('lib/sites/siteDesignSystems.ts');
 const {renderStaticSiteBody}=load('lib/sites/siteStaticRenderer.ts');
 const {staticSiteStylesFor}=load('lib/sites/siteStaticStyles.ts');
 const {parseGeneratedSite}=load('lib/sites/generatedProject.ts');
 const browser=await chromium.launch({headless:true});
 try {
  const tab=await browser.newPage({reducedMotion:'reduce'});
  await tab.route('**/*',route=>route.abort());
  for(const system of SITE_DESIGN_SYSTEMS) {
   const project=longFormExample(system),page=project.pages[0],hero=page.sections[0];
   hero.items=[];hero.body='Une visite aide à repérer les pierres à remplacer et les joints à préserver.';
   hero.cta={label:'Choisir une prestation',action:'services'};
   hero.presentation={headingColor:'#135380',bodyColor:'#416041',ctaColor:'#01266f',headingAlign:'center',bodyAlign:'right',ctaAlign:'center',headingSize:'medium',mediaSide:'left'};
   const parsed=parseGeneratedSite(project);
   assert.deepEqual(parsed?.pages[0].sections[0].presentation,hero.presentation,system.id);
   const files=new Map(build(input({project})).files.map(f=>[f.path,f.content]));
   assert.ok(Buffer.byteLength(files.get('assets/site.css'))<=262144);
   assert.ok(!files.get('services/index.html')?.includes('#135380'));
   for(const width of [1440,390]) {
    await tab.setViewportSize({width,height:844});
    const markup=width===1440?files.get('index.html').replace(/<link rel="stylesheet"[^>]+>/u,()=>'<style>'+files.get('assets/site.css')+'</style>'):
      '<!DOCTYPE html><style>body{margin:0}'+staticSiteStylesFor(project)+'</style>'+renderStaticSiteBody({project,pageId:'home'});
    await tab.setContent(markup,{waitUntil:'domcontentloaded'});
    const result=await tab.locator('#inrcy-section-home-1').evaluate(el=>{
     const h=el.querySelector('h1'),b=el.querySelector('.inrcy-site-cta'),p=el.querySelector('p:not(.inrcy-site-kicker)'),a=el.querySelector('figure');
     return {title:getComputedStyle(h).color,align:getComputedStyle(h).textAlign,body:getComputedStyle(p).textAlign,
      action:getComputedStyle(b).backgroundColor,ink:getComputedStyle(b).color,overflow:document.documentElement.scrollWidth>innerWidth+1,
      imageBefore:innerWidth<920||a.getBoundingClientRect().right<=h.getBoundingClientRect().left+2};
    });
    assert.deepEqual(result,{title:'rgb(19, 83, 128)',align:'center',body:'right',action:'rgb(1, 38, 111)',ink:'rgb(255, 255, 255)',overflow:false,imageBefore:true},system.id+' '+width);
   }
   hero.presentation.headingColor='red;}html{';
   assert.equal(parseGeneratedSite(project),null);
  }
 }finally{await browser.close();}
});
