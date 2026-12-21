import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {ACCOUNT,chromium,webkit,site,doc,field,words,openFixture} from './wordpress-connection.fixture.mjs';
import {modules} from './page-selection.fixture.mjs';

const load=modules();
const {sanitizeWordPressPreview}=load('lib/sites/wordpressPreviewDocument.ts');
const {widgetProfiles}=load('lib/sites/wordpressWidgetStyle.ts');
const kinds=Object.keys(widgetProfiles);
const php=process.env.INRCY_TEST_PHP_BINARY||process.env.INRCY_PHP_BIN||'php';
const hasPhp=!spawnSync(php,['--version'],{encoding:'utf8'}).error;
const style={color:'#112233',background:'#abcdea',fontSize:24,align:'center',lineHeight:140,font:'serif'};
function published(name){
  if(!hasPhp)return {values:Object.fromEntries(kinds.map(kind=>[kind,name==='spacing'?24:style]))};
  const path=fileURLToPath(new URL('./wordpress-companion-'+name+'.fixture.php',import.meta.url));
  const data=JSON.parse(execFileSync(php,[path,'extended'],{encoding:'utf8',timeout:15000}));
  assert.deepEqual(Object.keys(data.values),kinds);
  return data;
}
const spacing=published('spacing'),appearance=published('appearance');
const items=[
  {key:'button:text:0',widgetType:'button',text:'Devis'},
  {key:'icon-list:text__first:0',widgetType:'icon-list',row:1,text:'Accès'},
  {key:'icon-list:text__second:0',widgetType:'icon-list',row:2,text:'Appeler'},
  {key:'testimonial:testimonial_name:0',widgetType:'testimonial',text:'Jane'},
  {key:'call-to-action:button:0',widgetType:'call-to-action',text:'Visiter'},
];
const projection=items.map(({text,key})=>'<p data-inrcy-elementor="'+key+'">'+text+'</p>').join('\n');
const url=site.siteUrl+'/exemple/';
const widget=(id,content)=>'<div class="elementor-widget elementor-widget-'+id+'" data-id="'+id+'">'+content+'</div>';
const html='<html><head><style>.icon,.excluded{color:rgb(88, 88, 88);font-size:11px}.elementor-icon-list-item a{display:flex}</style></head>'+
  '<body><main data-elementor-id="12">'+
  widget('button','<div class="elementor-button-wrapper"><a class="elementor-button" href="/devis/"><span class="icon elementor-button-icon">+</span><span class="elementor-button-text"><strong>Devis</strong></span></a></div>')+
  widget('icon-list','<ul class="elementor-icon-list-items"><li class="elementor-icon-list-item"><a href="/acces/"><span class="elementor-icon-list-icon icon">!</span><span class="elementor-icon-list-text">Accès</span></a></li><li class="elementor-icon-list-item"><span class="elementor-icon-list-text">Appeler</span></li></ul>')+
  widget('testimonial','<div class="elementor-testimonial-wrapper"><span class="elementor-testimonial-name">Jane</span></div>')+
  widget('call-to-action','<div class="elementor-cta__content"><a class="elementor-cta__button" href="#visite">Visiter</a></div>')+
  kinds.slice(4).map(kind=>widget(kind,'<span class="'+widgetProfiles[kind].text.split(',')[0].slice(1)+'">Test</span>')).join('')+
  '<section data-elementor-id="13">'+widget('button','<span class="excluded elementor-button-text">Autre modèle</span>')+'</section>'+
  '</main></body></html>';
const theme=sanitizeWordPressPreview(html,url,{elementor:{id:12,items}});
function respond(req){
  if(req.path.endsWith('/pages/12'))return {ok:true,accountId:ACCOUNT,document:{...doc,url,siteCompanion:'1.3.0',
    editor:{kind:'elementor'},elementor:{revision:'c'.repeat(64),items},content:field(projection)}};
  if(req.path.endsWith('/preview'))return {ok:true,accountId:ACCOUNT,preview:{...theme,revision:doc.revision,scriptsDisabled:true}};
  for(const [name,state] of Object.entries({spacing,appearance})){
    if(req.path.endsWith('/'+name))return {ok:true,accountId:ACCOUNT,documentRevision:doc.revision,
      [name]:{version:1,revision:'a'.repeat(64),values:state.values,canUndo:false}};
  }
}
for(const engine of [chromium,webkit])test(engine.name()+' 1.3 previews the published CSS on linked labels only, preserving icons and nested templates',async()=>{
  const browser=await engine.launch();
  try{
    const {page,requests,errors}=await openFixture(browser,site,respond);
    page.setDefaultTimeout(15000);
    await page.setViewportSize({width:1400,height:850});
    await page.getByRole('button',{name:/Accueil/}).click();
    const frame=page.locator('iframe[title="'+words.workspacePreviewCurrent+'"]').contentFrame();
    const panel=page.locator('[data-wordpress-spacing]');
    const button=name=>page.getByRole('button',{name,exact:true});
    const waitFrame=()=>frame.locator('body').evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
    const links=()=>frame.locator('a').evaluateAll(nodes=>nodes.map(el=>el.getAttribute('href')));
    await frame.locator('.elementor-button-text [data-inrcy-ready]').waitFor();
    const before=await links();
    assert.equal(before.length,3);
    await frame.locator('.elementor-button-text [data-inrcy-ready]').click();
    await button(words.wpLook).click();
    await panel.getByRole('button',{name:words.wpSpaceSave,exact:true}).waitFor();
    await waitFrame();
    const css=()=>frame.locator('head style').evaluateAll(nodes=>nodes.find(el=>el.textContent.includes('data-id="button"'))?.textContent);
    if(hasPhp)assert.equal(await css(),appearance.css);
    const colors=selector=>frame.locator(selector).evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).color));
    assert.deepEqual(await colors('.elementor-button-text strong,.elementor-icon-list-text,.elementor-testimonial-name,.elementor-cta__button'),Array(5).fill('rgb(17, 34, 51)'));
    assert.deepEqual(await colors('.icon,.excluded'),Array(3).fill('rgb(88, 88, 88)'));
    assert.equal(await frame.locator('.elementor-icon-list-item a').evaluate(el=>getComputedStyle(el).justifyContent),'center');
    assert.equal(await frame.locator('.elementor-button').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(171, 205, 234)');
    await panel.getByRole('button',{name:words.workspaceCancel}).click();
    await frame.locator('.elementor-icon-list-text[data-inrcy-ready]').last().click();
    await button(words.wpSpaceAfter).click();
    await panel.getByRole('button',{name:'24 px',exact:true,pressed:true}).waitFor();
    await waitFrame();
    if(hasPhp)assert.equal(await css(),spacing.css+appearance.css);
    assert.equal(await frame.locator('.elementor-widget-icon-list').evaluate(el=>getComputedStyle(el).marginBottom),'24px');
    assert.deepEqual(await links(),before);
    assert.equal(requests.some(req=>req.method==='POST'),false);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
