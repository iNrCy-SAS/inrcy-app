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
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch({headless:true});
    try{
      const tab=await browser.newPage();
      const images=[project.visuals.hero,...project.visuals.gallery];
      await tab.route('**/*',route=>{
        const img=images.find(i=>i.url===route.request().url());
        return img?route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="'+img.width+'" height="'+img.height+'"/>'}):route.abort();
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
