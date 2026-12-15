import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {modules} from './page-selection.fixture.mjs';
import {ACCOUNT,chromium,webkit,site,doc,field,proposal,words,openFixture} from './wordpress-connection.fixture.mjs';

const load=modules();
const {sanitizeWordPressPreview}=load('lib/sites/wordpressPreviewDocument.ts');
const {wordPressBlockMap}=load('lib/sites/wordpressBlockMap.ts');
const {gutenbergTextRanges}=load('lib/sites/wordpressGutenbergText.ts');
const {validateWordPressContentPatch}=load('lib/sites/wordpressContent.ts');
const cta='<a href="/contact" class="inrcy-site-cta">Parler de votre communication <span aria-hidden="true">↗</span></a>';
const hero='<section class="inrcy-project-section"><h2>Une idée, plusieurs façons d’être visible</h2><p>Pour les artisans, commerçants, indépendants, TPE et PME, iNrCy réunit la création, l’adaptation, la diffusion et le suivi des contenus dans un même espace.</p><ul><li>Contenus préparés selon votre ADN</li><li>Diffusion sur les canaux sélectionnés</li><li>Suivi des publications et des performances</li></ul>'+cta+'</section>';
const raw='<!-- wp:html -->'+hero+'<section><h2>De l’idée au suivi</h2><img src="https://atelier.example/icons/business-dna.svg" alt="Identité"/></section><!-- /wp:html -->';
const title='Une communication qui avance avec vous';
const url=site.siteUrl+'/accueil/';
const theme='<html><head><style>body{background:#f7f4ee;color:#22272a;font:17px/1.6 Arial,sans-serif;margin:0}main{padding:0 7% 50px}section{display:grid;grid-template-columns:1fr 1.4fr;gap:30px 6%;padding:50px 0;border-bottom:1px solid #2222}h2{font:bold clamp(28px,3vw,54px)/1.13 Arial;margin:0;letter-spacing:-.035em}p{margin:0}ul{grid-column:1/-1;display:grid;grid-template-columns:repeat(3,1fr);gap:18px;padding:0;list-style:none}li{padding:24px;border:1px solid #0002;border-radius:20px;background:#eeeae6;font-size:15px}li:before{display:block;content:"⊙";margin-bottom:20px;color:#444}a{background:#b55832;color:white;padding:14px 26px;border-radius:30px;font-weight:bold;font-size:14px;justify-self:start}a span{display:none}a:after{content:" ↗";padding-left:12px}img{width:96px}.inrcy-site-intro-copy{display:none}@media(max-width:650px){section,ul{grid-template-columns:1fr;gap:18px}section{padding:24px 0}}</style></head><body><main><div class="inrcy-site-intro-copy">'+cta+'</div><div class="inrcy-site-sections">'+raw+'</div></main></body></html>';
const editableRanges=gutenbergTextRanges(raw);
const current={...doc,title:field(title),url,editor:{kind:'gutenberg'},content:{...field(raw),editableRanges,blockMap:wordPressBlockMap(raw,editableRanges)}};
const preview={...sanitizeWordPressPreview(theme,url,{rawHtml:raw,editableHtml:raw,title}),revision:doc.revision,scriptsDisabled:true};
async function setup(browser,shown=true){
  const result=await openFixture(browser,{...site,siteName:'Atelier local'},req=>{
    const base={ok:true,accountId:ACCOUNT};
    if(req.path.endsWith('/pages/12'))return {...base,document:shown?current:{...current,status:'draft'}};
    if(req.path.endsWith('/preview'))return {...base,preview};
    if(req.path.endsWith('/proposals'))return {...base,change:{...proposal,source:req.body.mode,changedFields:['content'],before:{content:raw},patch:req.body.patch??{content:raw.replace('Pour les artisans','Pour les professionnels')}}};
  },undefined,true);
  const {page}=result;
  await page.setViewportSize({width:1470,height:940});
  await page.getByRole('button',{name:words.wpEdit,exact:true}).first().click();
  const frame=page.locator('iframe').contentFrame();
  await frame.locator('p[data-inrcy-ready]').waitFor();
  const button=name=>page.getByRole('button',{name,exact:true});
  const shot=async label=>{if(process.env.INRCY_SITE_RESULT_SCREENSHOTS && browser.browserType()===chromium)await page.screenshot({path:path.join(process.env.INRCY_SITE_RESULT_SCREENSHOTS,label+'.png')});};
  return {...result,frame,button,shot};
}
for(const engine of [chromium,webkit])test(engine.name()+' inline updates the real heading, paragraph, card and CTA without replacing its icon',async()=>{
  const browser=await engine.launch();
  try{
    const {page,requests,errors,frame,button,shot}=await setup(browser);
    const heading=frame.locator('h2[data-inrcy-ready]').first();
    await heading.click();await heading.press('End');await page.keyboard.type(' !');
    await frame.locator('li[data-inrcy-ready]').first().fill('Un contenu fidèle à votre identité');
    const text=frame.locator('p[data-inrcy-ready]');
    await text.click();
    await text.fill('Préparez vos contenus, adaptez-les à chaque réseau et suivez leur diffusion depuis iNrCy.');
    await text.press('End');await page.keyboard.type(' Un seul espace.');
    await text.press('Home');await text.press('ArrowRight');await text.press('ArrowRight');
    const width=await page.locator('iframe').evaluate(el=>el.clientWidth);
    await shot('texte');
    await button(words.wpCollapse).click();
    assert.ok(await page.locator('iframe').evaluate(el=>el.clientWidth)>width);
    assert.ok((await text.textContent()).includes('Un seul espace.'));
    await shot('pleine-largeur');
    await button(words.wpExpand).click();
    assert.ok((await text.textContent()).includes('Un seul espace.'));
    const label=frame.locator('section a [data-inrcy-ready]');
    await label.click();await label.fill('Découvrir nos offres');
    await button(words.wpLink).waitFor();
    assert.equal(await page.getByRole('textbox',{name:words.wpText,exact:true}).count(),0);
    assert.equal(requests.filter(r=>r.method==='POST').length,0);
    await button(words.workspaceReview).click();
    await page.getByLabel(words.workspaceReviewed).waitFor();
    const req=requests.find(r=>r.path.endsWith('/proposals'));
    const expected=raw.replace('visible</h2>','visible !</h2>').replace('Contenus préparés selon votre ADN','Un contenu fidèle à votre identité').replace(/<p>.*?<\/p>/,'<p>Préparez vos contenus, adaptez-les à chaque réseau et suivez leur diffusion depuis iNrCy. Un seul espace.</p>').replace('Parler de votre communication','Découvrir nos offres');
    assert.equal(req.body.patch.content,expected);
    validateWordPressContentPatch(current,req.body.patch);
    assert.ok(!requests.some(r=>r.path.endsWith('/apply')));assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
test('direct AI request is bounded to the selected native paragraph, with no automatic publication',async()=>{
  const browser=await chromium.launch();
  try{
    const {frame,page,requests,errors,button,shot}=await setup(browser);
    await frame.locator('p').click();
    await frame.locator('p[data-inrcy-selected]').waitFor();
    await button(words.wordpressEditContent).click();
    await page.locator('#wordpress-ai-instruction').fill('Raccourcis ce paragraphe en gardant un ton professionnel.');
    await shot('ia');
    await page.getByRole('button',{name:new RegExp(words.workspaceGenerate)}).click();
    await page.getByLabel(words.workspaceReviewed).waitFor();
    assert.equal(requests.find(r=>r.path.endsWith('/proposals')).body.instruction,'[WP:content:'+raw.indexOf('Pour les')+':'+raw.indexOf('</p>')+'] Raccourcis ce paragraphe en gardant un ton professionnel.');
    assert.deepEqual(errors,[]);assert.ok(!requests.some(r=>r.path.endsWith('/apply')));
  }finally{await browser.close();}
});
test('block controls, parent selection, image, link, reorder and deletion all create reviewable changes',async()=>{
  const browser=await chromium.launch();
  try{
    for(const action of ['color','add','link','image','down','up','remove']){
      const {frame,page,requests,errors,button,shot}=await setup(browser);
      if(action==='image'){
        await frame.locator('img[data-inrcy-image]').click();
        await page.getByLabel(words.wpAlt).fill('Notre identité graphique');
        await shot('image');
      }else if(action==='link'){
        await frame.locator('section a [data-inrcy-ready]').click();
        await button(words.wpLink).click();
        await page.locator('input[placeholder="https://"]').fill('/contact/devis');
        await shot('lien');
      }else{
        await frame.locator('p').click();await frame.locator('p[data-inrcy-selected]').waitFor();
        if(action==='color'){
          await button(words.wpColor).click();
          await page.locator('input[type=color]').fill('#276498');
          await shot('couleur');
        }else if(action==='add'){
          await button(words.wpAddBlock).click();await button(words.wpHeading).click();
          await page.getByLabel(words.wpText,{exact:true}).last().fill('Votre visibilité locale');
          await shot('ajout');
        }else{
          if(action==='down')await page.getByLabel(words.wpParent).selectOption('1');
          await button(action==='down'?words.wpMoveDown:action==='up'?words.wpMoveUp:words.wpRemoveBlock).click();
        }
      }
      await button(words.workspaceReview).click();
      await page.getByLabel(words.workspaceReviewed).waitFor();
      const request=requests.find(r=>r.path.endsWith('/proposals')).body;
      assert.equal(request.blockOperation.kind,action);
      validateWordPressContentPatch(current,request.patch,undefined,{operation:request.blockOperation,reverse:false});
      assert.ok(!requests.some(r=>r.path.endsWith('/apply')));assert.deepEqual(errors,[]);
      await page.close();
    }
  }finally{await browser.close();}
});
test('draft content without a public theme remains editable at mobile widths',async()=>{
 const browser=await chromium.launch();
 try{
  const {page,frame,button,errors}=await setup(browser,false);
  await page.setViewportSize({width:390,height:844});
  await frame.locator('p[data-inrcy-ready]').fill('Mobile');
  await button(words.workspaceReview).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
